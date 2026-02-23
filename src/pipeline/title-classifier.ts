/**
 * Title Attitude Classification Module
 * Uses Z.AI GLM-4-Flash API to quickly classify post titles
 * Focuses on detecting negative attitudes to skip those posts
 */

import type { TitleClassification } from "../storage/models.js";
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
 * Handles cases where JSON is embedded in markdown or extra text
 */
function parseJsonResponse(content: string): TitleClassification | null {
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
        logger.error( "Failed to parse extracted JSON", jsonMatch[0]);
        return null;
      }
    }
    logger.error( "No JSON found in response", content.slice(0, 100));
    return null;
  }
}

/**
 * Validate classification result
 */
function validateClassification(result: any): result is TitleClassification {
  if (!result || typeof result !== "object") return false;

  const { attitude, reason } = result;

  if (typeof attitude !== "string") return false;
  if (!["positive", "neutral", "negative"].includes(attitude)) return false;
  if (typeof reason !== "string") return false;

  return true;
}

/**
 * Default system prompt for title classification
 */
const DEFAULT_SYSTEM_PROMPT = `快速判断这篇小红书帖子作者对保险的态度。

只需返回一个JSON：
{
  "attitude": "negative" 或 "neutral" 或 "positive",
  "reason": "一句话理由"
}

判断标准：
- negative: 标题含"坑"、"骗局"、"别买"、"骗人"、"垃圾"等强烈负面词
- neutral: 中性讨论、提问、分享经验
- positive: 正面评价、推荐、满意`;

/**
 * Classify a single title
 *
 * @param title - Post title to classify
 * @returns Classification result with attitude and reason
 */
export async function classifyTitle(title: string): Promise<TitleClassification> {
  const startTime = Date.now();
  const apiKey = getApiKey();

  if (!apiKey) {
    throw new Error("ZHIPU_API_KEY not set in environment");
  }

  const config = getConfig();
  const prompts = getPrompts();

  // Use prompt from config or default
  const systemPrompt = prompts.titleClassification?.systemPrompt || DEFAULT_SYSTEM_PROMPT;

  // Build user prompt
  const userPromptTemplate = prompts.titleClassification?.userPromptTemplate || "判断这篇帖子态度：{title}";
  const userPrompt = userPromptTemplate.replace("{title}", title);

  logger.debug( "Classifying title", {
    input: { title: title.slice(0, 50) },
  });

  try {
    const response = await fetch(ZHIPU_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.classification.title.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: config.classification.title.temperature,
        max_tokens: config.classification.title.maxTokens,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`API Error ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || "";

    const result = parseJsonResponse(content);

    if (!result || !validateClassification(result)) {
      throw new Error(`Invalid classification result: ${content.slice(0, 100)}`);
    }

    const duration = Date.now() - startTime;
    logger.success("Title classified successfully", {
      output: { attitude: result.attitude, reason: result.reason },
      metadata: { duration_ms: duration }
    });

    return result;

  } catch (error) {
    const duration = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error( "Classification failed", errorMessage, {
      metadata: { title: title.slice(0, 50), duration_ms: duration },
    });
    throw error;
  }
}

/**
 * Batch classify multiple titles
 * Processes titles in parallel with concurrency limit
 *
 * @param titles - Array of titles to classify
 * @param concurrency - Maximum parallel API calls (default: 3)
 * @returns Array of classification results
 */
export async function classifyTitlesBatch(
  titles: string[],
  concurrency: number = 3
): Promise<(TitleClassification | null)[]> {
  const results: (TitleClassification | null)[] = new Array(titles.length).fill(null);

  logger.info( "Starting batch classification", {
    input: { count: titles.length, concurrency },
  });

  // Process in batches
  for (let i = 0; i < titles.length; i += concurrency) {
    const batch = titles.slice(i, i + concurrency);
    const batchPromises = batch.map(async (title, batchIndex) => {
      const index = i + batchIndex;
      try {
        results[index] = await classifyTitle(title);
        // Add small delay between requests to be gentle with API
        await new Promise(resolve => setTimeout(resolve, 200));
      } catch (error) {
        logger.warn(`Failed to classify title ${index}`, { metadata: { error } });
        results[index] = null;
      }
    });

    await Promise.all(batchPromises);

    // Longer delay between batches
    if (i + concurrency < titles.length) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }

  const successCount = results.filter(r => r !== null).length;
  logger.info( "Batch classification completed", {
    output: { success: successCount, failed: titles.length - successCount },
  });

  return results;
}

/**
 * Quick check if title should be skipped based on keywords
 * This is a fast heuristic before calling the API
 *
 * @param title - Title to check
 * @returns true if title has strong negative patterns
 */
export function hasStrongNegativePattern(title: string): boolean {
  const strongNegativePatterns = [
    /骗局/,
    /大坑/,
    /别买/,
    /骗人/,
    /垃圾/,
    /忽悠/,
  ];

  return strongNegativePatterns.some(pattern => pattern.test(title));
}

/**
 * Cache for title classifications (in-memory)
 * In production, this would use the database cache
 */
const classificationCache = new Map<string, TitleClassification>();

/**
 * Classify title with caching
 *
 * @param title - Title to classify
 * @param useCache - Whether to use cache (default: true)
 * @returns Classification result
 */
export async function classifyTitleCached(
  title: string,
  useCache: boolean = true
): Promise<TitleClassification> {
  if (useCache && classificationCache.has(title)) {
    logger.debug( "Cache hit", {
      metadata: { title: title.slice(0, 30) },
    });
    return classificationCache.get(title)!;
  }

  const result = await classifyTitle(title);

  if (useCache) {
    classificationCache.set(title, result);
  }

  return result;
}

/**
 * Clear the classification cache
 */
export function clearClassificationCache(): void {
  classificationCache.clear();
}

/**
 * Get cache size
 */
export function getCacheSize(): number {
  return classificationCache.size;
}
