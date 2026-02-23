/**
 * POC: Lead Finder - Hybrid Approach
 *
 * Strategy:
 * 1. Search posts with medium engagement (10-100 comments)
 * 2. Classify post title to filter out negative posts
 * 3. For neutral/positive posts, crawl and classify comments
 * 4. Find real prospects in comments
 * 5. Send comment-level leads to Feishu
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { chromium, Browser, BrowserContext, Page } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LEADS_FILE = path.join(__dirname, "..", "data", "leads.json");
const COOKIES_FILE = path.join(__dirname, "..", "data", "cookies.json");

// Z.AI GLM API
const ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const ZHIPU_API_KEY = process.env.ZHIPU_API_KEY || "";

// Feishu config
const FEISHU_APP_ID = process.env.FEISHU_APP_ID || "";
const FEISHU_APP_SECRET = process.env.FEISHU_APP_SECRET || "";
const FEISHU_RECEIVER_IDS = (process.env.FEISHU_RECEIVER_IDS || "").split(",").map(id => id.trim()).filter(id => id);
const FEISHU_RECEIVER_TYPE = process.env.FEISHU_RECEIVER_TYPE || "open_id";

// Quick title classification - just filter negative posts
const TITLE_CLASSIFICATION_PROMPT = `快速判断这篇小红书帖子作者对保险的态度。

只需返回一个JSON：
{
  "attitude": "negative" 或 "neutral" 或 "positive",
  "reason": "一句话理由"
}

判断标准：
- negative: 标题含"坑"、"骗局"、"别买"、"骗人"、"垃圾"等强烈负面词
- neutral: 中性讨论、提问、分享经验
- positive: 正面评价、推荐、满意`;

// Comment classification - find real prospects
const COMMENT_CLASSIFICATION_PROMPT = `你是保险销售线索分析师。分析评论判断评论者是否是潜在客户。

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

interface Comment {
  id: string;
  content: string;
  authorName: string;
  authorId: string;
  likedCount: number;
  classification?: {
    purchase_potential: number;
    is_prospect: boolean;
    reason: string;
  };
}

interface PostLead {
  noteId: string;
  title: string;
  authorName: string;
  commentCount: number;
  likeCount: number;
  postAttitude: string;
  postUrl: string;
  prospectComments: Comment[];
  maxCommentPotential: number;
  combinedPotential: number;
}

class LeadFinder {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;

  async init(): Promise<void> {
    console.log("Launching browser...");
    this.browser = await chromium.launch({
      headless: true,
      args: ["--disable-blink-features=AutomationControlled", "--no-sandbox", "--disable-dev-shm-usage"],
    });

    const cookies = await this.loadCookies();
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 720 },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      locale: "zh-CN",
    });

    if (cookies.length > 0) {
      await this.context.addCookies(cookies);
      console.log(`Loaded ${cookies.length} cookies`);
    }

    this.page = await this.context.newPage();
    console.log("Browser ready.");
  }

  async close(): Promise<void> {
    if (this.page) await this.page.close();
    if (this.context) await this.context.close();
    if (this.browser) await this.browser.close();
  }

  private async loadCookies(): Promise<any[]> {
    if (fs.existsSync(COOKIES_FILE)) {
      try {
        return JSON.parse(fs.readFileSync(COOKIES_FILE, "utf-8"));
      } catch (e) {}
    }

    const a1 = process.env.XHS_A1 || "";
    const web_session = process.env.XHS_WEB_SESSION || "";
    const gid = process.env.XHS_GID || "";
    const webId = process.env.XHS_WEBID || "";

    if (!a1 || !web_session) return [];

    return [
      { name: "a1", value: a1, domain: ".xiaohongshu.com", path: "/" },
      { name: "web_session", value: web_session, domain: ".xiaohongshu.com", path: "/" },
      { name: "gid", value: gid, domain: ".xiaohongshu.com", path: "/" },
      { name: "webId", value: webId, domain: ".xiaohongshu.com", path: "/" },
    ];
  }

  async searchPosts(keyword: string): Promise<any[]> {
    if (!this.page) throw new Error("Browser not initialized");

    const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}`;
    console.log(`  Searching: ${keyword}`);

    await this.page.goto(searchUrl, { waitUntil: "networkidle", timeout: 30000 });
    await this.page.waitForTimeout(2000);

    await this.page.evaluate(() => window.scrollBy(0, 500));
    await this.page.waitForTimeout(1000);

    const feeds = await this.page.evaluate(() => {
      const state = (window as any).__INITIAL_STATE__;
      if (!state?.search?.feeds) return [];

      const feedsData = state.search.feeds.value || state.search.feeds._value || [];
      return feedsData.map((feed: any) => {
        const noteCard = feed.noteCard || {};
        const interactInfo = noteCard.interactInfo || {};
        return {
          id: feed.id || "",
          noteId: feed.id || "",
          displayTitle: noteCard.displayTitle || "",
          likedCount: parseInt(interactInfo.likedCount) || 0,
          commentCount: parseInt(interactInfo.commentCount) || 0,
          collectedCount: parseInt(interactInfo.collectedCount) || 0,
          user: noteCard.user?.nickname || "",
          xsecToken: feed.xsecToken || "",
        };
      });
    });

    return feeds;
  }

  async classifyTitle(title: string): Promise<{ attitude: string; reason: string }> {
    try {
      const response = await fetch(ZHIPU_API_URL, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${ZHIPU_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "glm-4-flash",
          messages: [
            { role: "system", content: TITLE_CLASSIFICATION_PROMPT },
            { role: "user", content: `判断这篇帖子态度：${title}` },
          ],
          temperature: 0.3,
          max_tokens: 100,
        }),
      });

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || "";
      const jsonMatch = content.match(/\{[\s\S]*\}/);

      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { attitude: "neutral", reason: "Failed to parse" };
    } catch (error) {
      return { attitude: "neutral", reason: "API error" };
    }
  }

  async classifyComment(comment: string): Promise<{ purchase_potential: number; is_prospect: boolean; reason: string } | null> {
    if (!comment || comment.trim().length < 2) {
      return { purchase_potential: 0.1, is_prospect: false, reason: "评论太短" };
    }

    try {
      const response = await fetch(ZHIPU_API_URL, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${ZHIPU_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "glm-4-flash",
          messages: [
            { role: "system", content: COMMENT_CLASSIFICATION_PROMPT },
            { role: "user", content: `分析评论："${comment}"` },
          ],
          temperature: 0.3,
          max_tokens: 100,
        }),
      });

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || "";
      const jsonMatch = content.match(/\{[\s\S]*\}/);

      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  async fetchComments(noteId: string, postTitle: string): Promise<Comment[]> {
    if (!this.page) return [];

    try {
      // Search for the post
      const searchKeyword = postTitle.slice(0, 20).replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '');
      const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(searchKeyword)}`;
      await this.page.goto(searchUrl, { waitUntil: "networkidle", timeout: 30000 });
      await this.page.waitForTimeout(2000);

      // Find and get the post URL
      const postUrl = await this.page.evaluate((targetNoteId: string) => {
        const state = (window as any).__INITIAL_STATE__;
        if (!state?.search?.feeds) return null;

        const feeds = state.search.feeds.value || state.search.feeds._value || [];
        const feedIndex = feeds.findIndex((f: any) => f.id === targetNoteId);

        if (feedIndex === -1) return null;

        const postItems = document.querySelectorAll('section.note-item');
        const postItem = postItems[feedIndex];
        if (!postItem) return null;

        const links = postItem.querySelectorAll('a');
        for (const link of links) {
          const href = link.getAttribute('href') || '';
          if (href.includes('/search_result/')) {
            return link.href;
          }
        }
        return null;
      }, noteId);

      if (!postUrl) return [];

      // Navigate to post
      await this.page.goto(postUrl, { waitUntil: "networkidle", timeout: 30000 });
      await this.page.waitForTimeout(3000);

      // Extract comments
      const comments = await this.page.evaluate(() => {
        const container = document.querySelector('div.comments-container');
        if (!container) return [];

        const commentEls = container.querySelectorAll('.comment-item, .comment, [class*="comment"]');
        const results: Comment[] = [];

        commentEls.forEach((el, idx) => {
          const contentEl = el.querySelector('.content, .comment-content, [class*="content"]');
          const content = contentEl?.textContent?.trim() || '';
          const authorEl = el.querySelector('.nickname, .name, .author, [class*="name"]');
          const author = authorEl?.textContent?.trim() || 'Unknown';

          if (content.length > 2 && content.length < 500) {
            results.push({
              id: `comment_${idx}`,
              content: content.slice(0, 300),
              authorName: author,
              authorId: '',
              likedCount: 0,
            });
          }
        });

        return results;
      });

      return comments;
    } catch (error) {
      console.log(`    Error fetching comments: ${error}`);
      return [];
    }
  }

  async sendToFeishu(leads: PostLead[]): Promise<void> {
    if (!FEISHU_APP_ID || !FEISHU_APP_SECRET || FEISHU_RECEIVER_IDS.length === 0) {
      console.log("⚠️ Feishu not configured, skipping notification");
      return;
    }

    // Get token
    const tokenResponse = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: FEISHU_APP_ID, app_secret: FEISHU_APP_SECRET }),
    });
    const tokenData = await tokenResponse.json();
    const token = tokenData.tenant_access_token;

    if (!token) {
      console.log("❌ Failed to get Feishu token");
      return;
    }

    // Build message
    const leadList = leads.map((lead, i) => {
      const topComments = lead.prospectComments
        .filter(c => c.classification?.is_prospect)
        .slice(0, 3)
        .map(c => `    💬 @${c.authorName}: "${c.content.slice(0, 50)}..."`)
        .join('\n');

      return `${i + 1}. [${lead.combinedPotential.toFixed(2)}] ${lead.title}
   👍 ${lead.likeCount} 💬 ${lead.commentCount}
   高潜评论者: ${lead.prospectComments.filter(c => c.classification?.is_prospect).length}人
${topComments}
   🔗 ${lead.postUrl}`;
    }).join('\n\n');

    const messageContent = `【保险线索通知 - 评论发现】

发现 ${leads.length} 个高潜力帖子，评论中有真实客户：

${leadList}

---
由 XHS Insurance Agent 自动发送
时间: ${new Date().toLocaleString("zh-CN")}`;

    // Send to each receiver
    for (const receiverId of FEISHU_RECEIVER_IDS) {
      await fetch(`https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=${FEISHU_RECEIVER_TYPE}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify({
          receive_id: receiverId,
          content: JSON.stringify({ text: messageContent }),
          msg_type: "text",
        }),
      });
      console.log(`  ✅ Sent to ${receiverId.slice(0, 15)}...`);
    }
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log("POC: Lead Finder - Comment-Focused Strategy");
  console.log("=".repeat(60));

  if (!ZHIPU_API_KEY) {
    console.log("❌ ZHIPU_API_KEY not set");
    return;
  }

  const finder = new LeadFinder();
  await finder.init();

  // Keywords focused on discussion
  const keywords = [
    "保险怎么买",
    "保险求推荐",
    "保险咨询",
    "重疾险怎么选",
    "宝宝保险",
    "家庭保险",
    "保险避坑",
  ];

  const allPosts: any[] = [];
  const leads: PostLead[] = [];

  try {
    console.log("\n📍 Step 1: Searching posts...\n");

    for (const keyword of keywords) {
      const posts = await finder.searchPosts(keyword);

      // Filter: 10-100 comments (medium engagement)
      const mediumPosts = posts.filter(p => p.commentCount >= 10 && p.commentCount <= 100);
      console.log(`    Found ${posts.length} posts, ${mediumPosts.length} with 10-100 comments`);

      allPosts.push(...mediumPosts);
      await new Promise(r => setTimeout(r, 2000));
    }

    // Dedupe
    const uniquePosts = Array.from(new Map(allPosts.map(p => [p.noteId, p])).values());
    console.log(`\n📊 Total unique posts with 10-100 comments: ${uniquePosts.length}`);

    console.log("\n📍 Step 2: Filter by title attitude, crawl comments for neutral/positive...\n");

    for (let i = 0; i < Math.min(uniquePosts.length, 15); i++) {
      const post = uniquePosts[i];
      console.log(`[${i + 1}] ${post.displayTitle.slice(0, 40)}... (${post.commentCount} comments)`);

      // Classify title
      const titleResult = await finder.classifyTitle(post.displayTitle);
      console.log(`    Title attitude: ${titleResult.attitude} (${titleResult.reason})`);

      if (titleResult.attitude === "negative") {
        console.log(`    ⏭️ Skipping negative post`);
        continue;
      }

      // Fetch and classify comments
      console.log(`    📥 Fetching comments...`);
      const comments = await finder.fetchComments(post.noteId, post.displayTitle);
      console.log(`    Found ${comments.length} comments`);

      if (comments.length === 0) continue;

      // Analyze top comments
      let prospectCount = 0;
      let maxPotential = 0;

      for (const comment of comments.slice(0, 15)) {
        const classification = await finder.classifyComment(comment.content);
        if (classification) {
          comment.classification = classification;
          if (classification.is_prospect) {
            prospectCount++;
            maxPotential = Math.max(maxPotential, classification.purchase_potential);
            console.log(`      💬 "${comment.content.slice(0, 30)}..." → ${classification.purchase_potential}`);
          }
        }
        await new Promise(r => setTimeout(r, 300));
      }

      if (prospectCount > 0) {
        const combinedPotential = Math.min(1.0, Math.max(0.5, maxPotential * 1.1));

        leads.push({
          noteId: post.noteId,
          title: post.displayTitle,
          authorName: post.user,
          commentCount: post.commentCount,
          likeCount: post.likedCount,
          postAttitude: titleResult.attitude,
          postUrl: `https://www.xiaohongshu.com/explore/${post.noteId}`,
          prospectComments: comments.filter(c => c.classification?.is_prospect),
          maxCommentPotential: maxPotential,
          combinedPotential,
        });

        console.log(`    ✅ ${prospectCount} prospects found, potential: ${combinedPotential.toFixed(2)}`);
      }

      await new Promise(r => setTimeout(r, 2000));
    }

    // Save results
    fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2));
    console.log(`\n💾 Saved ${leads.length} leads to: ${LEADS_FILE}`);

    // Summary
    console.log("\n" + "=".repeat(60));
    console.log("📊 Lead Finder Results:");
    console.log("=".repeat(60));
    console.log(`  Posts searched: ${uniquePosts.length}`);
    console.log(`  Posts with prospects: ${leads.length}`);
    console.log(`  Total prospect comments: ${leads.reduce((sum, l) => sum + l.prospectComments.length, 0)}`);

    if (leads.length > 0) {
      console.log("\n🌟 Top Leads:");
      leads.sort((a, b) => b.combinedPotential - a.combinedPotential);
      leads.slice(0, 5).forEach((lead, i) => {
        console.log(`  ${i + 1}. [${lead.combinedPotential.toFixed(2)}] ${lead.title.slice(0, 40)}...`);
        console.log(`     ${lead.prospectComments.length} prospects in comments`);
      });

      // Send to Feishu
      console.log("\n📱 Sending to Feishu...");
      await finder.sendToFeishu(leads.slice(0, 10));
    }

    console.log("=".repeat(60));
  } finally {
    await finder.close();
  }
}

main();
