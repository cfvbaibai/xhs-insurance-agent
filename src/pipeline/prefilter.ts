/**
 * Engagement Pre-filtering Module
 * Filters out low-quality posts before expensive LLM classification
 */

import type { RawPost, FilterResult, FilterStats } from "../storage/models.js";
import { getConfig } from "../config/index.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger('pipeline');

/**
 * Agent-related keywords in user nicknames
 */
const AGENT_KEYWORDS = [
  "保险人",
  "保险师",
  "保险顾问",
  "保险经纪人",
  "保险代理",
  "理财师",
  "IFA",
  "AIA",
  "友邦",
  "平安",
  "中国人寿",
  "太平洋保险",
  "代理人",
  "经纪",
  "明亚",
  "大童",
  "永达理",
  "泛华",
];

/**
 * Negative title patterns (strong complaints)
 */
const NEGATIVE_PATTERNS = [
  /骗局/,
  /大坑/,
  /避雷/,
  /千万别/,
  /别买/,
  /坑货/,
  /套路/,
  /骗子/,
  /骗纸/,
  /垃圾/,
  /忽悠/,
  /智商税/,
];

/**
 * Check if user nickname indicates an insurance agent
 */
function isAgentAccount(nickname: string | undefined): boolean {
  if (!nickname) return false;
  return AGENT_KEYWORDS.some((keyword) => nickname.includes(keyword));
}

/**
 * Check if title contains strong negative patterns
 * Note: We don't exclude these, just flag them for stricter classification
 */
export function hasNegativePattern(title: string): boolean {
  return NEGATIVE_PATTERNS.some((pattern) => pattern.test(title));
}

/**
 * Pre-filter configuration interface
 */
export interface PrefilterConfig {
  minComments: number;
  maxComments: number;
  minTitleLength: number;
  minEngagement: number;
}

/**
 * Get prefilter configuration from main config
 */
function getPrefilterConfig(): PrefilterConfig {
  const config = getConfig();
  return {
    minComments: config.crawler.commentRange.min,
    maxComments: config.crawler.commentRange.max,
    minTitleLength: 5,
    minEngagement: 0,
  };
}

/**
 * Check if post is already in database (duplicate check)
 * This is a placeholder - the actual implementation will query the database
 */
async function checkDuplicate(postId: string): Promise<boolean> {
  // TODO: Implement database check when storage layer is ready
  // For now, return false to not filter out any posts
  return false;
}

/**
 * Pre-filter posts before LLM classification
 *
 * Filters out:
 * - Empty or too short titles
 * - Agent accounts (insurance professionals)
 * - Zero engagement posts
 * - Posts with comment count outside the configured range
 * - Duplicate posts (already in database)
 *
 * @param posts - Raw posts from crawler
 * @param config - Optional prefilter configuration
 * @returns Filtered posts with statistics
 */
export async function prefilterPosts(
  posts: RawPost[],
  config?: PrefilterConfig
): Promise<FilterResult> {
  const filterConfig = config || getPrefilterConfig();
  const stats: FilterStats = {
    total: posts.length,
    excluded: 0,
    reasons: {
      emptyTitle: 0,
      agentAccount: 0,
      zeroEngagement: 0,
      tooShort: 0,
      duplicate: 0,
      outOfRange: 0,
    },
  };

  const filtered: RawPost[] = [];

  logger.info("Starting pre-filter", {
    input: { totalPosts: posts.length, config: filterConfig },
  });

  for (const post of posts) {
    let excluded = false;
    let reason = "";

    // Rule 1: Empty title
    if (!post.displayTitle || post.displayTitle.trim() === "") {
      stats.excluded++;
      stats.reasons.emptyTitle++;
      excluded = true;
      reason = "emptyTitle";
    }

    // Rule 2: Agent account
    if (!excluded && isAgentAccount(post.user?.nickname)) {
      stats.excluded++;
      stats.reasons.agentAccount++;
      excluded = true;
      reason = "agentAccount";
    }

    // Rule 3: Zero engagement (likely invalid or very low quality)
    const totalEngagement = (post.likedCount || 0) + (post.commentCount || 0) + (post.collectedCount || 0);
    if (!excluded && totalEngagement === 0) {
      stats.excluded++;
      stats.reasons.zeroEngagement++;
      excluded = true;
      reason = "zeroEngagement";
    }

    // Rule 4: Too short title (less than min characters)
    if (!excluded && post.displayTitle.length < filterConfig.minTitleLength) {
      stats.excluded++;
      stats.reasons.tooShort++;
      excluded = true;
      reason = "tooShort";
    }

    // Rule 5: Comment count out of range
    const commentCount = post.commentCount || 0;
    if (!excluded && (commentCount < filterConfig.minComments || commentCount > filterConfig.maxComments)) {
      stats.excluded++;
      stats.reasons.outOfRange++;
      excluded = true;
      reason = "outOfRange";
    }

    // Rule 6: Already classified (duplicate)
    if (!excluded) {
      const isDuplicate = await checkDuplicate(post.noteId || post.id);
      if (isDuplicate) {
        stats.excluded++;
        stats.reasons.duplicate++;
        excluded = true;
        reason = "duplicate";
      }
    }

    if (!excluded) {
      filtered.push(post);
    }
  }

  logger.info("Pre-filter completed", {
    output: {
      passed: filtered.length,
      excluded: stats.excluded,
      reasons: stats.reasons,
    },
    result: "success",
  });

  return { posts: filtered, stats };
}

/**
 * Log filter statistics in a readable format
 */
export function logFilterStats(stats: FilterStats): void {
  logger.info("Filter Statistics", {
    metadata: stats,
  });

  console.log("\n" + "=".repeat(50));
  console.log("Pre-filter Results:");
  console.log("=".repeat(50));
  console.log(`  📥 Total posts: ${stats.total}`);
  console.log(`  ✅ Passed filter: ${stats.total - stats.excluded}`);
  console.log(`  ❌ Excluded: ${stats.excluded}`);
  console.log("\n  Exclusion Reasons:");
  console.log(`    - Empty title: ${stats.reasons.emptyTitle}`);
  console.log(`    - Agent account: ${stats.reasons.agentAccount}`);
  console.log(`    - Zero engagement: ${stats.reasons.zeroEngagement}`);
  console.log(`    - Too short: ${stats.reasons.tooShort}`);
  console.log(`    - Comment count out of range: ${stats.reasons.outOfRange}`);
  console.log(`    - Duplicate: ${stats.reasons.duplicate}`);
  console.log("=".repeat(50));
}

/**
 * Quick check if post should be skipped without full filtering
 * Useful for early rejection
 */
export function quickSkipCheck(post: RawPost, config?: PrefilterConfig): boolean {
  const filterConfig = config || getPrefilterConfig();

  // Skip if empty title
  if (!post.displayTitle || post.displayTitle.trim() === "") {
    return true;
  }

  // Skip if agent account
  if (isAgentAccount(post.user?.nickname)) {
    return true;
  }

  // Skip if comment count clearly out of range
  const commentCount = post.commentCount || 0;
  if (commentCount < filterConfig.minComments || commentCount > filterConfig.maxComments) {
    return true;
  }

  return false;
}
