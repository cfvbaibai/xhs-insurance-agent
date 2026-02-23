/**
 * POC 1.1: Test XHS Authentication and Search using Playwright
 *
 * Key learnings from xiaohongshu-mcp:
 * 1. Uses browser automation (Rod/Playwright) instead of direct HTTP requests
 * 2. Search URL: https://www.xiaohongshu.com/search_result?keyword=XXX&source=web_explore_feed
 * 3. Data is extracted from window.__INITIAL_STATE__ JavaScript object
 * 4. Login check: look for .main-container .user .link-wrapper .channel element
 */
import "dotenv/config";
import { chromium, Browser, Page, BrowserContext, Cookie } from "playwright";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

// ES module compatibility
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const COOKIES_FILE = path.join(__dirname, "..", "data", "cookies.json");

interface XHSCookies {
  a1: string;
  web_session: string;
  gid: string;
  webId: string;
}

interface XHSFeed {
  id: string;
  noteId: string;
  displayTitle: string;
  desc?: string;
  type: string;
  likedCount: number;
  commentCount?: number;
  collectedCount?: number;
  user?: {
    nickname: string;
    userId: string;
  };
  xsecToken?: string;
}

interface XHSInitialState {
  search?: {
    feeds?: {
      value?: XHSFeed[];
      _value?: XHSFeed[];
    };
  };
}

class XHSPlaywrightClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;

  async init(headless: boolean = true): Promise<void> {
    console.log("Launching browser...");

    this.browser = await chromium.launch({
      headless,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });

    // Create context with cookies if available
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
  }

  async close(): Promise<void> {
    if (this.page) await this.page.close();
    if (this.context) await this.context.close();
    if (this.browser) await this.browser.close();
  }

  private async loadCookies(): Promise<Cookie[]> {
    // First, try to load from cookies file
    if (fs.existsSync(COOKIES_FILE)) {
      try {
        const data = fs.readFileSync(COOKIES_FILE, "utf-8");
        return JSON.parse(data);
      } catch (e) {
        console.log("Failed to load cookies from file:", e);
      }
    }

    // Fallback: try to load from environment variables
    const envCookies: XHSCookies = {
      a1: process.env.XHS_A1 || "",
      web_session: process.env.XHS_WEB_SESSION || "",
      gid: process.env.XHS_GID || "",
      webId: process.env.XHS_WEBID || "",
    };

    const missing = Object.entries(envCookies)
      .filter(([, value]) => !value)
      .map(([key]) => key);

    if (missing.length > 0) {
      console.log(`No cookies found. Missing: ${missing.join(", ")}`);
      return [];
    }

    // Convert to Playwright cookie format
    return [
      {
        name: "a1",
        value: envCookies.a1,
        domain: ".xiaohongshu.com",
        path: "/",
      },
      {
        name: "web_session",
        value: envCookies.web_session,
        domain: ".xiaohongshu.com",
        path: "/",
      },
      {
        name: "gid",
        value: envCookies.gid,
        domain: ".xiaohongshu.com",
        path: "/",
      },
      {
        name: "webId",
        value: envCookies.webId,
        domain: ".xiaohongshu.com",
        path: "/",
      },
    ];
  }

  async saveCookies(): Promise<void> {
    if (!this.context) return;

    const cookies = await this.context.cookies();
    const dir = path.dirname(COOKIES_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(COOKIES_FILE, JSON.stringify(cookies, null, 2));
    console.log(`Saved ${cookies.length} cookies to ${COOKIES_FILE}`);
  }

  async checkLoginStatus(): Promise<boolean> {
    if (!this.page) throw new Error("Browser not initialized");

    console.log("Checking login status...");
    await this.page.goto("https://www.xiaohongshu.com/explore", {
      waitUntil: "networkidle",
    });

    await this.page.waitForTimeout(2000);

    // Check for login indicator element
    const isLoggedIn = await this.page
      .locator(".main-container .user .link-wrapper .channel")
      .count()
      .then((count) => count > 0);

    console.log(`Login status: ${isLoggedIn ? "Logged in" : "Not logged in"}`);
    return isLoggedIn;
  }

  async search(keyword: string): Promise<XHSFeed[]> {
    if (!this.page) throw new Error("Browser not initialized");

    const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed`;
    console.log(`Searching for: ${keyword}`);
    console.log(`URL: ${searchUrl}`);

    await this.page.goto(searchUrl, { waitUntil: "networkidle" });

    // Wait for __INITIAL_STATE__ to be available
    console.log("Waiting for page data...");
    await this.page.waitForFunction(
      () => {
        return (
          (window as any).__INITIAL_STATE__ !== undefined &&
          (window as any).__INITIAL_STATE__?.search?.feeds !== undefined
        );
      },
      { timeout: 30000 }
    );

    // Extract data from __INITIAL_STATE__
    const feeds = await this.page.evaluate(() => {
      const state = (window as any).__INITIAL_STATE__;
      if (!state?.search?.feeds) return [];

      const feedsData = state.search.feeds.value || state.search.feeds._value || [];
      return feedsData.map((feed: any) => {
        const noteCard = feed.noteCard || {};
        const user = noteCard.user || {};
        const interactInfo = noteCard.interactInfo || {};
        return {
          id: feed.id || "",
          noteId: feed.id || "", // feed.id is the note ID
          displayTitle: noteCard.displayTitle || "",
          desc: noteCard.desc || "",
          type: noteCard.type || "",
          likedCount: parseInt(interactInfo.likedCount) || 0,
          commentCount: parseInt(interactInfo.commentCount) || 0,
          collectedCount: parseInt(interactInfo.collectedCount) || 0,
          user: user.nickname
            ? {
                nickname: user.nickname || user.nickName || "",
                userId: user.userId || "",
              }
            : undefined,
          xsecToken: feed.xsecToken || "",
        };
      });
    });

    console.log(`Found ${feeds.length} feeds`);
    return feeds;
  }

  async loginWithQRCode(): Promise<boolean> {
    if (!this.page) throw new Error("Browser not initialized");

    console.log("Opening login page...");
    await this.page.goto("https://www.xiaohongshu.com/explore", {
      waitUntil: "networkidle",
    });

    await this.page.waitForTimeout(2000);

    // Check if already logged in
    const isLoggedIn = await this.checkLoginStatus();
    if (isLoggedIn) {
      console.log("Already logged in!");
      return true;
    }

    // Get QR code
    const qrCodeElement = this.page.locator(".login-container .qrcode-img");
    if (await qrCodeElement.count()) {
      const qrSrc = await qrCodeElement.getAttribute("src");
      console.log("\n========================================");
      console.log("Please scan the QR code in the browser");
      console.log("QR Code URL:", qrSrc?.substring(0, 100) + "...");
      console.log("========================================\n");
    }

    // Wait for login (up to 4 minutes)
    console.log("Waiting for login...");
    try {
      await this.page
        .locator(".main-container .user .link-wrapper .channel")
        .waitFor({ timeout: 240000 });
      console.log("Login successful!");
      await this.saveCookies();
      return true;
    } catch (e) {
      console.log("Login timeout or failed");
      return false;
    }
  }
}

async function main() {
  const client = new XHSPlaywrightClient();

  try {
    // Initialize browser (set headless: false to see the browser)
    await client.init(process.env.HEADLESS !== "false");

    // Check login status
    const isLoggedIn = await client.checkLoginStatus();

    if (!isLoggedIn) {
      console.log("\nNot logged in. Starting QR code login...");
      const loginSuccess = await client.loginWithQRCode();
      if (!loginSuccess) {
        console.log("Login failed. Exiting.");
        return;
      }
    }

    // Test search
    console.log("\n" + "=".repeat(50));
    console.log("Testing search functionality");
    console.log("=".repeat(50));

    const feeds1 = await client.search("人寿保险");
    console.log(`First search: ${feeds1.length} feeds`);

    // Wait and search again
    await new Promise(r => setTimeout(r, 3000));
    if (global.gc) global.gc(); // Force garbage collection
    const feeds2 = await client.search("重疾险");
    console.log(`Second search: ${feeds2.length} feeds`);

    const feeds = [...feeds1, ...feeds2];

    // Continue with more keywords for POC 1.2
    await new Promise(r => setTimeout(r, 3000));
    if (global.gc) global.gc();
    const feeds3 = await client.search("储蓄险");
    console.log(`Third search: ${feeds3.length} feeds`);

    await new Promise(r => setTimeout(r, 3000));
    if (global.gc) global.gc();
    const feeds4 = await client.search("养老保险");
    console.log(`Fourth search: ${feeds4.length} feeds`);

    await new Promise(r => setTimeout(r, 3000));
    if (global.gc) global.gc();
    const feeds5 = await client.search("买保险推荐");
    console.log(`Fifth search: ${feeds5.length} feeds`);

    const allFeeds = [...feeds1, ...feeds2, ...feeds3, ...feeds4, ...feeds5];

    // Save results to JSON
    const resultsFile = path.join(__dirname, "..", "data", "results.json");
    const dataDir = path.dirname(resultsFile);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(resultsFile, JSON.stringify(allFeeds, null, 2));
    console.log(`\nSaved ${allFeeds.length} posts to ${resultsFile}`);

    // Display results
    console.log("\n--- Search Results ---");
    for (let i = 0; i < Math.min(5, allFeeds.length); i++) {
      const feed = allFeeds[i];
      console.log(`\n[${i + 1}] ${feed.displayTitle || "(No title)"}`);
      console.log(`    Type: ${feed.type}`);
      console.log(`    Likes: ${feed.likedCount} | Comments: ${feed.commentCount} | Collects: ${feed.collectedCount}`);
      if (feed.user) {
        console.log(`    Author: ${feed.user.nickname}`);
      }
      console.log(`    URL: https://www.xiaohongshu.com/explore/${feed.noteId}`);
    }

    // Success criteria check
    console.log("\n" + "=".repeat(50));
    console.log("POC 1.1 + 1.2 Results:");
    console.log(`  ✅ Browser automation working`);
    console.log(`  ✅ Found ${allFeeds.length} items`);
    console.log(`  ${allFeeds.length >= 10 ? "✅" : "❌"} At least 10 items (${allFeeds.length} found)`);
    console.log(`  ${allFeeds.length >= 50 ? "✅" : "❌"} POC 1.2: 50+ posts (${allFeeds.length} found)`);
    console.log("=".repeat(50));

  } catch (error) {
    console.error("Error:", error);
  } finally {
    await client.close();
  }
}

main();
