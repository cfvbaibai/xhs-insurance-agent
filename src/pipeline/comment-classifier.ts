/**
 * Comment Prospect Analysis Module
 * Uses Z.AI GLM-4-Flash API to analyze comment purchase intent
 * Identifies high-potential prospects in post comments
 */

import type { CommentClassification, RawComment } from "../storage/models.js";
import { getConfig } from "../config/index.js";
import { getPrompts } from "../config/index.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger('classifier');

/**
 * Z.AI GLM API configuration
 */
const ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";

/**
 * Get API key from environment
 */
function getApiKey(): string {
  return process.env.ZHIPU_API_KEY || "";
}

/**
 * Parse JSON from LLM response
 */
function parseJsonResponse(content: string): CommentClassification | null {
  try {
    // Try direct parse first
    return JSON.parse(content);
  } catch {
    // Try to extract JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {
        logger.error("Failed to parse extracted JSON", { metadata: { content: jsonMatch[0] } });
        return null;
      }
    }
    logger.error("No JSON found in response", { metadata: { content: content.slice(0, 100) } });
    return null;
  }
}

/**
 * Validate comment classification result
 */
function validateClassification(result: any): result is CommentClassification {
  if (!result || typeof result !== "object") return false;

  const { purchase_potential, is_prospect, reason } = result;

  if (typeof purchase_potential !== "number") return false;
  if (purchase_potential < 0 || purchase_potential > 1) return false;
  if (typeof is_prospect !== "boolean") return false;
  if (typeof reason !== "string") return false;

  return true;
}

/**
 * Default system prompt for comment classification
 */
const DEFAULT_SYSTEM_PROMPT = `你是保险销售线索分析师。分析评论判断评论者是否是潜在客户。

高潜力评论 (potential = 0.7-1.0)：
- 明确询问购买："怎么买?", "哪里买?", "求链接", "私信我"
- 询问价格："多少钱?", "保费多少?"
- 求推荐："求推荐", "有靠谱的吗", "哪个好"
- 表达购买意向："想买", "准备买", "正在考虑"
- 询问细节："保什么?", "怎么理赔?"

低潜力评论 (potential = 0.1-0.3)：
- 纯表情、无意义
- 已买过的分享
- 代理人广告
- 纯吐槽

返回JSON：
{
  "purchase_potential": 0.0-1.0,
  "is_prospect": true/false,
  "reason": "简短理由"
}`;

/**
 * Quick keyword-based classification for obvious cases
 * Avoids API call for clear low-potential comments
 */
function quickKeywordClassify(content: string): CommentClassification | null {
  const trimmedContent = content.trim();

  // Empty or very short
  if (trimmedContent.length < 2) {
    return {
      purchase_potential: 0.1,
      is_prospect: false,
      reason: "空评论或太短"
    };
  }

  // Pure emojis
  if (/^[\p{Emoji}\s]+$/u.test(trimmedContent)) {
    return {
      purchase_potential: 0.1,
      is_prospect: false,
      reason: "纯表情"
    };
  }

  // High potential keywords
  const highPotentialKeywords = [
    "怎么买", "哪里买", "求链接", "私信", "加微信",
    "多少钱", "保费", "价格", "贵吗",
    "求推荐", "推荐个", "靠谱的", "哪个好",
    "想买", "准备买", "正在考虑", "打算买",
    "保什么", "怎么理赔", "理赔难吗"
  ];

  if (highPotentialKeywords.some(kw => content.includes(kw))) {
    return {
      purchase_potential: 0.7,
      is_prospect: true,
      reason: "包含购买意向关键词"
    };
  }

  // Agent keywords
  const agentKeywords = [
    "我是保险", "保险代理人", "保险经纪人",
    "联系我", "咨询我", "找我买", "找我投保"
  ];

  if (agentKeywords.some(kw => content.includes(kw))) {
    return {
      purchase_potential: 0.1,
      is_prospect: false,
      reason: "疑似保险代理人"
    };
  }

  return null; // Need LLM classification
}

/**
 * Classify a single comment
 *
 * @param content - Comment content to classify
 * @returns Classification result with purchase potential and prospect status
 */
export async function classifyComment(content: string): Promise<CommentClassification> {
  const startTime = Date.now();

  // Quick keyword-based classification
  const quickResult = quickKeywordClassify(content);
  if (quickResult) {
    logger.debug( "Quick keyword classification", {
      output: quickResult,
      metadata: { content: content.slice(0, 30) },
    });
    return quickResult;
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("ZHIPU_API_KEY not set in environment");
  }

  const config = getConfig();
  const prompts = getPrompts();

  // Use prompt from config or default
  const systemPrompt = prompts.commentClassification?.systemPrompt || DEFAULT_SYSTEM_PROMPT;

  // Build user prompt
  const userPromptTemplate = prompts.commentClassification?.userPromptTemplate || '分析评论："{comment}"';
  const userPrompt = userPromptTemplate.replace("{comment}", content);

  logger.debug( "Classifying comment via API", {
    input: { content: content.slice(0, 50) },
  });

  try {
    const response = await fetch(ZHIPU_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.classification.comment.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: config.classification.comment.temperature,
        max_tokens: config.classification.comment.maxTokens,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`API Error ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    const apiContent = data.choices?.[0]?.message?.content || "";

    const result = parseJsonResponse(apiContent);

    if (!result || !validateClassification(result)) {
      throw new Error(`Invalid classification result: ${apiContent.slice(0, 100)}`);
    }

    // Apply prospect threshold from config
    const prospectThreshold = config.classification.comment.prospectThreshold;
    result.is_prospect = result.purchase_potential >= prospectThreshold;

    const duration = Date.now() - startTime;
    logger.success("Comment classified successfully", {
      output: {
        purchase_potential: result.purchase_potential,
        is_prospect: result.is_prospect,
        reason: result.reason
      },
      metadata: { duration_ms: duration }
    });

    return result;

  } catch (error) {
    const duration = Date.now() - startTime;
    logger.error("Classification failed", error, {
      metadata: { content: content.slice(0, 50), duration_ms: duration }
    });
    throw error;
  }
}

/**
 * Batch classify multiple comments
 * Processes comments sequentially with rate limiting
 *
 * @param comments - Array of comments to classify
 * @returns Array of classification results (null for failures)
 */
export async function classifyCommentsBatch(
  comments: string[] | RawComment[]
): Promise<(CommentClassification | null)[]> {
  const config = getConfig();
  const rateLimitMs = 500; // Default rate limit between API calls

  // Extract content if RawComment objects
  const contents = comments.map(c =>
    typeof c === "string" ? c : c.content
  );

  const results: (CommentClassification | null)[] = new Array(contents.length).fill(null);

  logger.info( "Starting batch classification", {
    input: { count: contents.length, rateLimitMs },
  });

  for (let i = 0; i < contents.length; i++) {
    try {
      results[i] = await classifyComment(contents[i]);

      // Rate limiting delay
      if (i < contents.length - 1) {
        await new Promise(resolve => setTimeout(resolve, rateLimitMs));
      }
    } catch (error) {
      logger.warn(`Failed to classify comment ${i}`, { metadata: { error } });
      results[i] = null;
    }
  }

  const successCount = results.filter(r => r !== null).length;
  const prospectCount = results.filter(r => r?.is_prospect).length;

  logger.info( "Batch classification completed", {
    output: {
      success: successCount,
      failed: contents.length - successCount,
      prospects: prospectCount
    },
  });

  return results;
}

/**
 * Filter comments to only process the most relevant ones
 * Prioritizes comments that are more likely to be prospects
 *
 * @param comments - Array of comments to filter
 * @param maxComments - Maximum comments to return
 * @returns Filtered array of comments
 */
export function filterRelevantComments(
  comments: RawComment[],
  maxComments: number = 15
): RawComment[] {
  if (comments.length <= maxComments) {
    return comments;
  }

  // Sort by engagement (likes) to get most visible comments
  const sorted = [...comments].sort((a, b) => (b.likedCount || 0) - (a.likedCount || 0));

  // Take top N comments
  return sorted.slice(0, maxComments);
}

/**
 * Count prospects in classified comments
 *
 * @param classifications - Array of classification results
 * @returns Number of prospects and max potential
 */
export function summarizeProspects(
  classifications: (CommentClassification | null)[]
): { prospectCount: number; maxPotential: number; avgPotential: number } {
  const validClassifications = classifications.filter((c): c is CommentClassification => c !== null);

  if (validClassifications.length === 0) {
    return { prospectCount: 0, maxPotential: 0, avgPotential: 0 };
  }

  const prospects = validClassifications.filter(c => c.is_prospect);
  const potentials = validClassifications.map(c => c.purchase_potential);

  return {
    prospectCount: prospects.length,
    maxPotential: Math.max(...potentials),
    avgPotential: potentials.reduce((a, b) => a + b, 0) / potentials.length
  };
}
