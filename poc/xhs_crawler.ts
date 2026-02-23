/**
 * POC 1.2: Minimal XHS Crawler for Data Extraction
 * With safe rate limiting to avoid detection
 *
 * Rate Limiting Strategy (based on community best practices):
 * - Min delay between searches: 8-15 seconds
 * - Long break every 5-8 searches: 60-120 seconds
 * - Max searches per session: 15
 * - Max searches per hour: 20
 */
import "dotenv/config";
import { chromium, Browser, BrowserContext, Page, Cookie } from "playwright";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const COOKIES_FILE = path.join(__dirname, "..", "data", "cookies.json");
const RESULTS_FILE = path.join(__dirname, "..", "data", "results.json");
const RATE_LIMIT_FILE = path.join(__dirname, "..", "data", "rate_limit.json");

// ============== RATE LIMITING CONFIGURATION ==============
const RATE_LIMIT_CONFIG = {
  // Minimum delay between searches (seconds)
  MIN_DELAY: 8,
  // Maximum delay between searches (seconds)
  MAX_DELAY: 15,

  // Take a long break every N searches
  LONG_BREAK_INTERVAL_MIN: 5,
  LONG_BREAK_INTERVAL_MAX: 8,

  // Long break duration (seconds)
  LONG_BREAK_MIN: 60,
  LONG_BREAK_MAX: 120,

  // Maximum searches per session (single run)
  MAX_SEARCHES_PER_SESSION: 15,

  // Maximum searches per hour (tracked across runs)
  MAX_SEARCHES_PER_HOUR: 20,

  // Simulate human scrolling behavior
  ENABLE_SCROLL_SIMULATION: true,
};

interface RateLimitState {
  hourlySearches: number;
  hourlyResetAt: string; // ISO timestamp
  sessionSearches: number;
}

interface XHSFeed {
  id: string;
  noteId: string;
  displayTitle: string;
  type: string;
  likedCount: number;
  commentCount: number;
  collectedCount: number;
  user?: { nickname: string; userId: string };
  xsecToken: string;
  keyword: string;
  discoveredAt: string;
}

class XHSCrawler {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private rateLimitState: RateLimitState;

  constructor() {
    this.rateLimitState = this.loadRateLimitState();
  }

  private loadRateLimitState(): RateLimitState {
    if (fs.existsSync(RATE_LIMIT_FILE)) {
      const state = JSON.parse(fs.readFileSync(RATE_LIMIT_FILE, "utf-8"));
      // Reset hourly counter if hour has passed
      if (new Date(state.hourlyResetAt) < new Date()) {
        return { hourlySearches: 0, hourlyResetAt: this.getNextHourReset(), sessionSearches: 0 };
      }
      return state;
    }
    return { hourlySearches: 0, hourlyResetAt: this.getNextHourReset(), sessionSearches: 0 };
  }

  private saveRateLimitState(): void {
    const dataDir = path.dirname(RATE_LIMIT_FILE);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(RATE_LIMIT_FILE, JSON.stringify(this.rateLimitState, null, 2));
  }

  private getNextHourReset(): string {
    const now = new Date();
    now.setHours(now.getHours() + 1, 0, 0, 0);
    return now.toISOString();
  }

  private getRandomDelay(min: number, max: number): number {
    return (min + Math.random() * (max - min)) * 1000;
  }

  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}m ${remainingSeconds}s`;
  }

  async init(): Promise<void> {
    console.log("Launching browser...");
    this.browser = await chromium.launch({
      headless: true,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-dev-shm-usage",
      ],
    });

    const cookies = await this.loadCookies();
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 720 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      locale: "zh-CN",
    });

    if (cookies.length > 0) {
      await this.context.addCookies(cookies);
      console.log(`Loaded ${cookies.length} cookies`);
    }

    this.page = await this.context.newPage();

    // Check login status first
    console.log("Checking login status...");
    await this.page.goto("https://www.xiaohongshu.com/explore", {
      waitUntil: "networkidle",
    });
    await this.page.waitForTimeout(2000);
    console.log("Session ready.");
  }

  async close(): Promise<void> {
    this.saveRateLimitState();
    if (this.page) await this.page.close();
    if (this.context) await this.context.close();
    if (this.browser) await this.browser.close();
  }

  private async loadCookies(): Promise<Cookie[]> {
    // First, try to load from cookies file
    if (fs.existsSync(COOKIES_FILE)) {
      try {
        return JSON.parse(fs.readFileSync(COOKIES_FILE, "utf-8"));
      } catch (e) {
        console.log("Failed to load cookies from file:", e);
      }
    }

    // Fallback: try to load from environment variables
    const a1 = process.env.XHS_A1 || "";
    const web_session = process.env.XHS_WEB_SESSION || "";
    const gid = process.env.XHS_GID || "";
    const webId = process.env.XHS_WEBID || "";

    if (!a1 || !web_session || !gid || !webId) {
      console.log("No cookies found in file or environment variables");
      console.log("Please either:");
      console.log("  1. Run 'pnpm poc:auth' to login and save cookies, OR");
      console.log("  2. Set XHS_A1, XHS_WEB_SESSION, XHS_GID, XHS_WEBID in .env");
      return [];
    }

    console.log("Loading cookies from environment variables");
    return [
      { name: "a1", value: a1, domain: ".xiaohongshu.com", path: "/" },
      { name: "web_session", value: web_session, domain: ".xiaohongshu.com", path: "/" },
      { name: "gid", value: gid, domain: ".xiaohongshu.com", path: "/" },
      { name: "webId", value: webId, domain: ".xiaohongshu.com", path: "/" },
    ];
  }

  private async simulateHumanBehavior(): Promise<void> {
    if (!RATE_LIMIT_CONFIG.ENABLE_SCROLL_SIMULATION || !this.page) return;

    // Random scroll to simulate human behavior
    const scrollTimes = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < scrollTimes; i++) {
      const scrollAmount = 100 + Math.floor(Math.random() * 300);
      await this.page.evaluate((amount) => {
        window.scrollBy(0, amount);
      }, scrollAmount);
      await this.page.waitForTimeout(300 + Math.random() * 500);
    }
  }

  async search(keyword: string): Promise<XHSFeed[]> {
    if (!this.page) throw new Error("Browser not initialized");

    const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed`;
    console.log(`  Searching: ${keyword}`);

    await this.page.goto(searchUrl, { waitUntil: "networkidle" });

    // Simulate human scrolling
    await this.simulateHumanBehavior();

    await this.page.waitForFunction(
      () => {
        return (
          (window as any).__INITIAL_STATE__ !== undefined &&
          (window as any).__INITIAL_STATE__?.search?.feeds !== undefined
        );
      },
      { timeout: 30000 }
    );

    const feeds = await this.page.evaluate((kw: string) => {
      const state = (window as any).__INITIAL_STATE__;
      if (!state?.search?.feeds) return [];

      const feedsData = state.search.feeds.value || state.search.feeds._value || [];
      return feedsData.map((feed: any) => {
        const noteCard = feed.noteCard || {};
        const user = noteCard.user || {};
        const interactInfo = noteCard.interactInfo || {};
        return {
          id: feed.id || "",
          noteId: feed.id || "",
          displayTitle: noteCard.displayTitle || "",
          type: noteCard.type || "",
          likedCount: parseInt(interactInfo.likedCount) || 0,
          commentCount: parseInt(interactInfo.commentCount) || 0,
          collectedCount: parseInt(interactInfo.collectedCount) || 0,
          user: user.nickname
            ? { nickname: user.nickname || user.nickName || "", userId: user.userId || "" }
            : undefined,
          xsecToken: feed.xsecToken || "",
          keyword: kw,
          discoveredAt: new Date().toISOString(),
        };
      });
    }, keyword);

    // Update rate limit counters
    this.rateLimitState.hourlySearches++;
    this.rateLimitState.sessionSearches++;
    this.saveRateLimitState();

    return feeds;
  }

  async crawl(keywords: string[]): Promise<XHSFeed[]> {
    const allFeeds: XHSFeed[] = [];

    // Check rate limits
    if (this.rateLimitState.hourlySearches >= RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR) {
      const resetTime = new Date(this.rateLimitState.hourlyResetAt);
      console.log(`\n⚠️  HOURLY RATE LIMIT REACHED (${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR} searches/hour)`);
      console.log(`   Resuming allowed at: ${resetTime.toLocaleTimeString()}`);
      return allFeeds;
    }

    // Calculate how many searches we can do
    const remainingHourly = RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR - this.rateLimitState.hourlySearches;
    const remainingSession = RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_SESSION - this.rateLimitState.sessionSearches;
    const maxSearches = Math.min(remainingHourly, remainingSession, keywords.length);

    if (maxSearches < keywords.length) {
      console.log(`\n⚠️  Rate limit: Processing ${maxSearches}/${keywords.length} keywords this session`);
      console.log(`   (Hourly: ${this.rateLimitState.hourlySearches}/${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR}, Session: ${this.rateLimitState.sessionSearches}/${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_SESSION})`);
    }

    // Determine when to take long breaks
    const longBreakAfter = RATE_LIMIT_CONFIG.LONG_BREAK_INTERVAL_MIN +
      Math.floor(Math.random() * (RATE_LIMIT_CONFIG.LONG_BREAK_INTERVAL_MAX - RATE_LIMIT_CONFIG.LONG_BREAK_INTERVAL_MIN));

    for (let i = 0; i < Math.min(maxSearches, keywords.length); i++) {
      const keyword = keywords[i];
      const currentSearch = this.rateLimitState.sessionSearches;
      console.log(`\n[${currentSearch}/${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_SESSION}] ${keyword}`);

      try {
        const feeds = await this.search(keyword);
        console.log(`  Found: ${feeds.length} posts`);
        allFeeds.push(...feeds);
      } catch (error) {
        console.log(`  Error: ${error}`);
      }

      // Check if we should continue
      if (i >= maxSearches - 1) break;

      // Decide on delay
      const searchesSinceBreak = (i + 1) % longBreakAfter;
      const shouldTakeLongBreak = searchesSinceBreak === 0 && i < maxSearches - 1;

      if (shouldTakeLongBreak) {
        // Long break to simulate human behavior
        const delay = this.getRandomDelay(RATE_LIMIT_CONFIG.LONG_BREAK_MIN, RATE_LIMIT_CONFIG.LONG_BREAK_MAX);
        console.log(`  📚 Taking a break (human-like pause): ${this.formatDuration(delay)}...`);
        await new Promise((r) => setTimeout(r, delay));
      } else {
        // Normal delay between searches
        const delay = this.getRandomDelay(RATE_LIMIT_CONFIG.MIN_DELAY, RATE_LIMIT_CONFIG.MAX_DELAY);
        console.log(`  Waiting ${this.formatDuration(delay)}...`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }

    return allFeeds;
  }

  getRateLimitStatus(): { hourly: number; session: number; maxHourly: number; maxSession: number } {
    return {
      hourly: this.rateLimitState.hourlySearches,
      session: this.rateLimitState.sessionSearches,
      maxHourly: RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR,
      maxSession: RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_SESSION,
    };
  }
}

async function main() {
  const crawler = new XHSCrawler();

  // Keywords focused on purchase intent and help-seeking
  // Organized by intent strength and category
  const keywords = [
    // ===== HIGH PURCHASE INTENT =====
    // Direct questions about buying
    "想买保险",
    "保险求推荐",
    "保险怎么选",
    "保险哪家好",
    "小白买保险",
    "第一次买保险",

    // ===== PRODUCT COMPARISON =====
    // Users actively comparing products
    "保险测评对比",
    "重疾险对比",
    "医疗险推荐",
    "意外险怎么买",
    "年金险收益",
    "寿险怎么选",

    // ===== LIFE EVENT TRIGGERS =====
    // Major life events that create insurance needs
    "新生儿保险",
    "宝宝保险",
    "怀孕保险",
    "结婚保险",
    "新手爸妈保险",
    "房贷保险",
    "家庭保险规划",

    // ===== HELP-SEEKING =====
    // Users asking for guidance
    "保险咨询",
    "保险避坑指南",
    "保险方案定制",
    "保险怎么买最划算",

    // ===== EXISTING KEYWORDS (kept for compatibility) =====
    "保险避坑",
    "保险性价比",
    "重疾险求推荐",
    "年金险咨询",
  ];

  try {
    await crawler.init();

    console.log("=".repeat(60));
    console.log("POC 1.2: XHS Crawler with Safe Rate Limiting");
    console.log("=".repeat(60));
    console.log("\n📊 Rate Limit Configuration:");
    console.log(`   Delay between searches: ${RATE_LIMIT_CONFIG.MIN_DELAY}-${RATE_LIMIT_CONFIG.MAX_DELAY}s`);
    console.log(`   Max searches/session: ${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_SESSION}`);
    console.log(`   Max searches/hour: ${RATE_LIMIT_CONFIG.MAX_SEARCHES_PER_HOUR}`);
    console.log(`   Long break every: ${RATE_LIMIT_CONFIG.LONG_BREAK_INTERVAL_MIN}-${RATE_LIMIT_CONFIG.LONG_BREAK_INTERVAL_MAX} searches`);
    console.log("=".repeat(60));

    const feeds = await crawler.crawl(keywords);
    const uniqueFeeds = Array.from(new Map(feeds.map((f) => [f.noteId, f])).values());

    const dataDir = path.dirname(RESULTS_FILE);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

    // Merge with existing results instead of overwriting
    let existingFeeds: XHSFeed[] = [];
    if (fs.existsSync(RESULTS_FILE)) {
      existingFeeds = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf-8"));
    }
    const allFeeds = [...existingFeeds, ...uniqueFeeds];
    const allUniqueFeeds = Array.from(new Map(allFeeds.map((f) => [f.noteId, f])).values());
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(allUniqueFeeds, null, 2));

    const status = crawler.getRateLimitStatus();
    console.log("\n" + "=".repeat(60));
    console.log("POC 1.2 Results:");
    console.log(`  This session: ${feeds.length} posts (${uniqueFeeds.length} unique)`);
    console.log(`  Total stored: ${allUniqueFeeds.length} unique posts`);
    console.log(`  Rate limit usage: ${status.hourly}/${status.maxHourly} hourly, ${status.session}/${status.maxSession} session`);
    console.log("=".repeat(60));

    if (status.hourly >= status.maxHourly) {
      console.log("\n⏳ Hourly limit reached. Run again later for more results.");
    }
  } catch (error) {
    console.error("Error:", error);
  } finally {
    await crawler.close();
  }
}

main();
