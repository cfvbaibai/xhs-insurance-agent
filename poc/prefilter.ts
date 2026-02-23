/**
 * POC: Pre-filtering Module for Insurance Post Classification
 * Filters out invalid/low-quality posts before LLM classification
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CLASSIFIED_FILE = path.join(__dirname, "..", "data", "classified.json");

// Agent-related keywords in user nicknames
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
];

// Negative title patterns (strong complaints)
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
];

export interface XHSFeed {
  id: string;
  noteId: string;
  displayTitle: string;
  desc?: string;
  type: string;
  likedCount: number;
  commentCount: number;
  collectedCount: number;
  user?: { nickname: string; userId: string };
  xsecToken: string;
  keyword?: string;
  discoveredAt?: string;
}

export interface FilterResult {
  posts: XHSFeed[];
  stats: FilterStats;
}

export interface FilterStats {
  total: number;
  excluded: number;
  reasons: {
    emptyTitle: number;
    agentAccount: number;
    zeroEngagement: number;
    tooShort: number;
    duplicate: number;
  };
}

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
 * Load already classified post IDs
 */
function loadClassifiedIds(): Set<string> {
  if (!fs.existsSync(CLASSIFIED_FILE)) {
    return new Set();
  }
  try {
    const data = JSON.parse(fs.readFileSync(CLASSIFIED_FILE, "utf-8"));
    return new Set(data.map((p: XHSFeed) => p.noteId || p.id));
  } catch {
    return new Set();
  }
}

/**
 * Pre-filter posts before LLM classification
 */
export function prefilterPosts(posts: XHSFeed[], skipDuplicateCheck = false): FilterResult {
  const stats: FilterStats = {
    total: posts.length,
    excluded: 0,
    reasons: {
      emptyTitle: 0,
      agentAccount: 0,
      zeroEngagement: 0,
      tooShort: 0,
      duplicate: 0,
    },
  };

  const classifiedIds = skipDuplicateCheck ? new Set<string>() : loadClassifiedIds();
  const filtered: XHSFeed[] = [];

  for (const post of posts) {
    // Rule 1: Empty title
    if (!post.displayTitle || post.displayTitle.trim() === "") {
      stats.excluded++;
      stats.reasons.emptyTitle++;
      continue;
    }

    // Rule 2: Agent account
    if (isAgentAccount(post.user?.nickname)) {
      stats.excluded++;
      stats.reasons.agentAccount++;
      continue;
    }

    // Rule 3: Zero engagement (likely invalid or very low quality)
    if (post.likedCount === 0 && post.commentCount === 0 && post.collectedCount === 0) {
      stats.excluded++;
      stats.reasons.zeroEngagement++;
      continue;
    }

    // Rule 4: Too short title (less than 5 characters)
    if (post.displayTitle.length < 5) {
      stats.excluded++;
      stats.reasons.tooShort++;
      continue;
    }

    // Rule 5: Already classified (duplicate)
    if (classifiedIds.has(post.noteId || post.id)) {
      stats.excluded++;
      stats.reasons.duplicate++;
      continue;
    }

    filtered.push(post);
  }

  return { posts: filtered, stats };
}

/**
 * Print filter statistics
 */
export function printFilterStats(stats: FilterStats): void {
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
  console.log(`    - Duplicate: ${stats.reasons.duplicate}`);
  console.log("=".repeat(50));
}

// CLI test
if (process.argv[1] === __filename) {
  const RESULTS_FILE = path.join(__dirname, "..", "data", "results.json");

  if (!fs.existsSync(RESULTS_FILE)) {
    console.log("❌ No results.json file found");
    process.exit(1);
  }

  const posts: XHSFeed[] = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf-8"));
  console.log(`Testing prefilter on ${posts.length} posts...`);

  const { posts: filtered, stats } = prefilterPosts(posts, true);
  printFilterStats(stats);

  console.log(`\nSample of filtered posts (first 5):`);
  filtered.slice(0, 5).forEach((p, i) => {
    const negative = hasNegativePattern(p.displayTitle) ? "⚠️ NEGATIVE" : "";
    console.log(`  ${i + 1}. ${p.displayTitle.slice(0, 40)}... ${negative}`);
  });
}
