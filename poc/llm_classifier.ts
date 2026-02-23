/**
 * POC 2: LLM Intent Classification for Insurance Posts
 * Uses Z.AI GLM-5 to classify posts by intent and conversion potential
 *
 * Improvements:
 * - Pre-filtering to remove invalid/agent content
 * - Refined system prompt for stricter scoring
 * - Post-processing to enforce business rules
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { prefilterPosts, printFilterStats, hasNegativePattern, type XHSFeed, type FilterStats } from "./prefilter.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RESULTS_FILE = path.join(__dirname, "..", "data", "results.json");
const CLASSIFIED_FILE = path.join(__dirname, "..", "data", "classified.json");

// Z.AI GLM API
const ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const ZHIPU_API_KEY = process.env.ZHIPU_API_KEY || "";

// Improved System Prompt with stricter scoring
const SYSTEM_PROMPT = `你是一个专业的保险销售内容分析师，负责筛选高潜力的保险客户线索。

## 核心目标
识别对保险持**中性或积极态度**、并且**正在寻求帮助或咨询**的用户。

## 必须排除的情况（conversion_potential = 0.1-0.2, suggested_action = "ignore"）：
1. **强烈负面态度**：
   - 明确表示"保险都是骗人的"、"千万别买保险"
   - 标题含"坑"、"骗局"、"避雷"、"套路"且态度负面
   - 情绪激动的投诉/维权内容

2. **已购买客户的问题**：
   - "保单到期...不给钱"、"理赔被拒"等售后问题
   - 已经是客户，不是潜在客户

3. **从业者内容**：
   - 保险代理人/经纪人发布的推广内容
   - 保险招聘/求职相关内容
   - 标题含"揭秘"、"内部消息"的推广文

## 低潜力情况（conversion_potential = 0.3-0.4, suggested_action = "monitor"）：
- 纯粹分享保险知识/经验（无购买意向）
- 已购买保险的正面分享/晒单
- 一般性讨论，无明显购买需求
- 对保险有疑问但态度消极

## 高潜力情况（conversion_potential = 0.6-1.0, suggested_action = "respond"）：
- 明确提问"XX保险怎么买"、"求推荐保险"
- 正在对比不同保险产品
- 提到人生事件触发的需求（结婚、生子、买房）
- 对保险持开放态度，表达困惑需要建议
- 使用"想了解"、"考虑买"、"纠结选"等词汇

## 评分原则
- 宁可漏掉一个潜在客户，不要浪费时间在无效线索上
- 有疑问时，倾向给更低分数
- 投诉类内容一律给0.1-0.2分

## 输出格式（仅返回JSON）：
{
  "intent": "意图类型 (question/comparison/sharing/complaint/promotion/discussion/other)",
  "attitude": "对保险的态度 (positive/neutral/negative)",
  "confidence": 置信度 (0.0-1.0),
  "conversion_potential": 转化潜力 (0.0-1.0),
  "summary": "一句话总结",
  "negative_signals": ["负面信号列表"],
  "positive_signals": ["正面信号列表"],
  "suggested_action": "建议行动 (respond/monitor/ignore)"
}`;

interface ClassificationResult {
  intent: string;
  attitude: string;
  confidence: number;
  conversion_potential: number;
  summary: string;
  negative_signals: string[];
  positive_signals: string[];
  suggested_action: string;
}

interface ClassifiedPost extends XHSFeed {
  classification?: ClassificationResult;
  classificationError?: string;
  prefiltered?: boolean;
  rulesApplied?: boolean;
}

/**
 * Apply business rules to classification result
 * Ensures consistent scoring regardless of LLM variations
 */
function applyBusinessRules(classification: ClassificationResult, post: XHSFeed): ClassificationResult {
  const result = { ...classification };

  // Rule 1: Complaints with negative attitude should never exceed 0.2
  if (classification.intent === "complaint" && classification.attitude === "negative") {
    result.conversion_potential = Math.min(classification.conversion_potential, 0.2);
    result.suggested_action = "ignore";
  }

  // Rule 2: Promotion content should be ignored
  if (classification.intent === "promotion") {
    result.conversion_potential = Math.min(classification.conversion_potential, 0.2);
    result.suggested_action = "ignore";
  }

  // Rule 3: Negative signals > positive signals → cap at 0.3
  const negCount = classification.negative_signals?.length || 0;
  const posCount = classification.positive_signals?.length || 0;
  if (negCount > posCount && negCount > 0) {
    result.conversion_potential = Math.min(result.conversion_potential, 0.3);
  }

  // Rule 4: Title has strong negative pattern → cap at 0.2
  if (hasNegativePattern(post.displayTitle)) {
    result.conversion_potential = Math.min(result.conversion_potential, 0.3);
    if (classification.attitude === "negative") {
      result.conversion_potential = Math.min(result.conversion_potential, 0.2);
      result.suggested_action = "ignore";
    }
  }

  // Rule 5: Ensure action matches potential (final override)
  if (result.conversion_potential >= 0.6) {
    result.suggested_action = "respond";
  } else if (result.conversion_potential <= 0.2) {
    result.suggested_action = "ignore";
  } else {
    result.suggested_action = "monitor";
  }

  return result;
}

async function classifyPost(post: XHSFeed): Promise<ClassificationResult | null> {
  const userPrompt = `请分析以下小红书内容，判断作者是否是潜在保险客户：

标题：${post.displayTitle || "(无标题)"}
互动数据：点赞${post.likedCount} | 评论${post.commentCount} | 收藏${post.collectedCount}

请重点关注：
1. 作者对保险的态度（信任/怀疑/开放）
2. 是否有明确的保险需求或购买意向
3. 是否是保险从业者发布的推广内容
4. 是否值得保险代理人花时间跟进

记住：宁可漏掉一个潜在客户，不要推荐无效线索。`;

  const response = await fetch(ZHIPU_API_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${ZHIPU_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-4-flash",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 300,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`API Error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || "";

  // Parse JSON from response
  try {
    // Try to extract JSON from the response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    return JSON.parse(content);
  } catch {
    console.log(`  Failed to parse: ${content.slice(0, 100)}...`);
    return null;
  }
}

async function main() {
  console.log("=".repeat(50));
  console.log("POC 2: LLM Intent Classification (Improved)");
  console.log("=".repeat(50));

  if (!ZHIPU_API_KEY) {
    console.log("❌ ZHIPU_API_KEY not set in .env file");
    console.log("Please add: ZHIPU_API_KEY=your_api_key");
    return;
  }

  // Load posts from crawler results
  if (!fs.existsSync(RESULTS_FILE)) {
    console.log(`❌ Results file not found: ${RESULTS_FILE}`);
    console.log("Please run crawler first (pnpm poc:crawl)");
    return;
  }

  const rawPosts: XHSFeed[] = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf-8"));
  console.log(`Loaded ${rawPosts.length} raw posts`);

  // Step 1: Pre-filter posts
  console.log("\n📋 Step 1: Pre-filtering posts...");
  const { posts: filteredPosts, stats: filterStats } = prefilterPosts(rawPosts);
  printFilterStats(filterStats);

  // Step 2: Classify all filtered posts
  const postsToClassify = filteredPosts; // Process ALL posts

  console.log(`\n🤖 Step 2: Classifying ${postsToClassify.length} posts...\n`);

  const classifiedPosts: ClassifiedPost[] = [];

  for (let i = 0; i < postsToClassify.length; i++) {
    const post = postsToClassify[i];
    const negativeFlag = hasNegativePattern(post.displayTitle) ? "⚠️ " : "";
    console.log(`[${i + 1}/${postsToClassify.length}] ${negativeFlag}${post.displayTitle.slice(0, 35)}...`);

    try {
      let classification = await classifyPost(post);

      if (classification) {
        // Step 3: Apply business rules
        const originalScore = classification.conversion_potential;
        classification = applyBusinessRules(classification, post);
        const rulesApplied = originalScore !== classification.conversion_potential;

        console.log(`  Intent: ${classification.intent} | Attitude: ${classification.attitude} | Potential: ${classification.conversion_potential}${rulesApplied ? " (adjusted)" : ""}`);

        classifiedPosts.push({
          ...post,
          classification,
          prefiltered: true,
          rulesApplied,
        });
      } else {
        classifiedPosts.push({ ...post, classificationError: "Failed to parse response" });
      }
    } catch (error) {
      console.log(`  Error: ${error}`);
      classifiedPosts.push({ ...post, classificationError: String(error) });
    }

    // Rate limiting delay
    if (i < postsToClassify.length - 1) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  // Save results
  fs.writeFileSync(CLASSIFIED_FILE, JSON.stringify(classifiedPosts, null, 2));
  console.log(`\n💾 Saved to: ${CLASSIFIED_FILE}`);

  // Summary statistics
  const successful = classifiedPosts.filter((p) => p.classification).length;
  const byIntent: Record<string, number> = {};
  const byAction: Record<string, number> = { respond: 0, monitor: 0, ignore: 0 };
  let totalPotential = 0;
  let highPotentialCount = 0;

  for (const post of classifiedPosts) {
    if (post.classification) {
      const { intent, suggested_action, conversion_potential } = post.classification;
      byIntent[intent] = (byIntent[intent] || 0) + 1;
      byAction[suggested_action] = (byAction[suggested_action] || 0) + 1;
      totalPotential += conversion_potential;
      if (conversion_potential >= 0.5) highPotentialCount++;
    }
  }

  console.log("\n" + "=".repeat(50));
  console.log("📊 Classification Results:");
  console.log("=".repeat(50));
  console.log(`  ✅ Successfully classified: ${successful}/${postsToClassify.length}`);
  console.log(`  📈 Avg Conversion Potential: ${(totalPotential / successful).toFixed(2)}`);
  console.log(`  ⭐ High potential posts (≥0.5): ${highPotentialCount}`);

  console.log("\n  By Intent:");
  for (const [intent, count] of Object.entries(byIntent)) {
    console.log(`    - ${intent}: ${count}`);
  }

  console.log("\n  By Action:");
  console.log(`    - respond: ${byAction.respond} 🎯`);
  console.log(`    - monitor: ${byAction.monitor} 👀`);
  console.log(`    - ignore: ${byAction.ignore} ❌`);

  // Show high potential posts
  if (highPotentialCount > 0) {
    console.log("\n🌟 High Potential Leads:");
    classifiedPosts
      .filter((p) => p.classification && p.classification.conversion_potential >= 0.5)
      .forEach((p, i) => {
        console.log(`  ${i + 1}. [${p.classification!.conversion_potential}] ${p.displayTitle.slice(0, 40)}...`);
      });
  }

  // Show rules applied count
  const rulesAppliedCount = classifiedPosts.filter((p) => p.rulesApplied).length;
  if (rulesAppliedCount > 0) {
    console.log(`\n⚙️ Business rules adjusted ${rulesAppliedCount} post(s)`);
  }

  console.log("=".repeat(50));
}

main();
