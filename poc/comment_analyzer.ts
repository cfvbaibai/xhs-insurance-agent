/**
 * POC: Comment Analyzer for Insurance Lead Discovery
 *
 * Strategy: Comment authors often show higher purchase intent than post authors.
 * If any commenter asks questions like "怎么买?", "求推荐", "多少钱",
 * we can reply to that comment to acquire the client.
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { chromium, Browser, BrowserContext, Page, Cookie } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CLASSIFIED_FILE = path.join(__dirname, "..", "data", "classified.json");
const COMMENTS_FILE = path.join(__dirname, "..", "data", "comments.json");
const COOKIES_FILE = path.join(__dirname, "..", "data", "cookies.json");

// Z.AI GLM API
const ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const ZHIPU_API_KEY = process.env.ZHIPU_API_KEY || "";

// Comment classification prompt - focused on purchase intent
const COMMENT_CLASSIFICATION_PROMPT = `你是一个保险销售线索分析师，负责分析社交媒体评论中的购买意向。

## 任务
分析评论内容，判断评论者是否是潜在保险客户。

## 高潜力评论特征（potential = 0.6-1.0）：
- 明确询问购买方式："怎么买?", "哪里买?", "求链接"
- 询问价格："多少钱?", "保费多少?", "贵吗"
- 询问推荐："求推荐", "有靠谱的吗", "哪个好"
- 表达购买意向："想买", "准备买", "正在考虑"
- 询问细节："保什么?", "理赔难吗?", "有什么坑"
- 提供联系方式求联系："私信", "加微信", "联系方式"

## 低潜力评论特征（potential = 0.1-0.3）：
- 纯表情或无意义评论
- 已经买过的分享
- 纯吐槽或抱怨
- 代理人广告

## 输出格式（仅返回JSON）：
{
  "intent": "意图 (purchase_question/price_inquiry/recommendation_request/detail_inquiry/contact_request/other)",
  "purchase_potential": 购买潜力 (0.0-1.0),
  "is_prospect": 是否潜在客户 (true/false),
  "reason": "简短理由"
}`;

interface Comment {
  id: string;
  content: string;
  authorName: string;
  authorId: string;
  likedCount: number;
  createdAt?: string;
  classification?: CommentClassification;
  classificationError?: string;
}

interface CommentClassification {
  intent: string;
  purchase_potential: number;
  is_prospect: boolean;
  reason: string;
}

interface PostWithComments {
  noteId: string;
  displayTitle: string;
  authorName: string;
  postPotential: number;
  comments: Comment[];
  commentProspectCount: number;
  maxCommentPotential: number;
  combinedPotential: number;
}

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

class CommentAnalyzer {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;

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
    console.log("Browser ready.");
  }

  async close(): Promise<void> {
    if (this.page) await this.page.close();
    if (this.context) await this.context.close();
    if (this.browser) await this.browser.close();
  }

  private async loadCookies(): Promise<Cookie[]> {
    // Try file first
    if (fs.existsSync(COOKIES_FILE)) {
      try {
        return JSON.parse(fs.readFileSync(COOKIES_FILE, "utf-8"));
      } catch (e) {
        console.log("Failed to load cookies from file");
      }
    }

    // Fallback to environment variables
    const a1 = process.env.XHS_A1 || "";
    const web_session = process.env.XHS_WEB_SESSION || "";
    const gid = process.env.XHS_GID || "";
    const webId = process.env.XHS_WEBID || "";

    if (!a1 || !web_session || !gid || !webId) {
      console.log("No cookies available");
      return [];
    }

    return [
      { name: "a1", value: a1, domain: ".xiaohongshu.com", path: "/" },
      { name: "web_session", value: web_session, domain: ".xiaohongshu.com", path: "/" },
      { name: "gid", value: gid, domain: ".xiaohongshu.com", path: "/" },
      { name: "webId", value: webId, domain: ".xiaohongshu.com", path: "/" },
    ];
  }

  async fetchComments(noteId: string, postTitle: string): Promise<Comment[]> {
    if (!this.page) throw new Error("Browser not initialized");

    console.log(`  Navigating to post: ${postTitle.slice(0, 30)}...`);

    try {
      // Step 1: Go to search results with a keyword from the title
      const searchKeyword = postTitle.slice(0, 20).replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '');
      const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(searchKeyword)}`;
      await this.page.goto(searchUrl, { waitUntil: "networkidle", timeout: 30000 });
      await this.page.waitForTimeout(2000);

      // Step 2: Find the post URL and navigate directly
      // Note: Each note-item has two <a> tags - use the one with /search_result/ not /explore/
      const postUrl = await this.page.evaluate((targetNoteId: string) => {
        const state = (window as any).__INITIAL_STATE__;
        if (!state?.search?.feeds) return null;

        const feeds = state.search.feeds.value || state.search.feeds._value || [];
        const feedIndex = feeds.findIndex((f: any) => f.id === targetNoteId || f.noteId === targetNoteId);

        if (feedIndex === -1) return null;

        // Find the correct <a> tag with /search_result/ href
        const postItems = document.querySelectorAll('section.note-item');
        const postItem = postItems[feedIndex];
        if (!postItem) return null;

        // Get the <a> with /search_result/ href (not /explore/)
        const links = postItem.querySelectorAll('a');
        for (const link of links) {
          const href = link.getAttribute('href') || '';
          if (href.includes('/search_result/')) {
            return link.href;
          }
        }
        return null;
      }, noteId);

      if (!postUrl) {
        console.log(`    Could not find post in search results`);
        return [];
      }

      console.log(`    Navigating to: ${postUrl}`);
      await this.page.goto(postUrl, { waitUntil: "networkidle", timeout: 30000 });
      await this.page.waitForTimeout(3000);

      // Step 3: Debug page structure and extract comments
      const result = await this.page.evaluate(() => {
        const debug: any = {};

        // Check various containers
        debug.hasCommentsContainer = !!document.querySelector('div.comments-container');
        debug.hasCommentsEl = !!document.querySelector('.comments-el');
        debug.hasCommentsClass = !!document.querySelector('[class*="comments"]');

        // Check if we're on a post detail page
        debug.url = window.location.href;
        debug.hasNoteContent = !!document.querySelector('.note-content, [class*="note-detail"]');

        // Try to find comments
        const container = document.querySelector('div.comments-container');
        if (!container) {
          return { comments: [], debug };
        }

        const commentEls = container.querySelectorAll('.comment-item, .comment, [class*="comment"]');
        debug.commentElements = commentEls.length;

        const results: any[] = [];
        commentEls.forEach((el, idx) => {
          const contentEl = el.querySelector('.content, .comment-content, [class*="content"]');
          const content = contentEl?.textContent?.trim() || '';
          const authorEl = el.querySelector('.nickname, .name, .author, [class*="name"], [class*="nickname"]');
          const author = authorEl?.textContent?.trim() || 'Unknown';

          if (content.length > 2 && content.length < 500 && content !== author) {
            results.push({
              id: `comment_${idx}`,
              content: content.slice(0, 500),
              authorName: author,
              authorId: '',
              likedCount: 0,
            });
          }
        });

        return { comments: results, debug };
      });

      console.log(`    Debug: ${JSON.stringify(result.debug)}`);
      console.log(`    Found ${result.comments.length} comments`);
      return result.comments;

      console.log(`    Found ${comments.length} comments`);
      return comments;
    } catch (error) {
      console.log(`    Error: ${error}`);
      return [];
    }
  }

  async classifyComment(comment: Comment): Promise<CommentClassification | null> {
    if (!comment.content || comment.content.trim().length === 0) {
      return {
        intent: "other",
        purchase_potential: 0.1,
        is_prospect: false,
        reason: "空评论",
      };
    }

    const userPrompt = `分析这条评论：
"${comment.content}"

判断评论者是否有购买保险的意向。`;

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
            { role: "user", content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: 150,
        }),
      });

      if (!response.ok) {
        throw new Error(`API Error ${response.status}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || "";

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return null;
    } catch (error) {
      console.log(`    Comment classification error: ${error}`);
      return null;
    }
  }

  calculateCombinedPotential(postPotential: number, maxCommentPotential: number): number {
    // If any comment has high potential, boost the overall score
    // Formula: max(post_potential, comment_potential * 1.2) capped at 1.0
    // This ensures that a high-potential commenter makes the post valuable
    if (maxCommentPotential >= 0.6) {
      return Math.min(1.0, Math.max(postPotential, maxCommentPotential * 1.1));
    }
    // Slight boost if there are medium-potential comments
    if (maxCommentPotential >= 0.4) {
      return Math.min(1.0, postPotential + 0.1);
    }
    return postPotential;
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log("POC: Comment Analyzer for Lead Discovery");
  console.log("=".repeat(60));

  if (!ZHIPU_API_KEY) {
    console.log("❌ ZHIPU_API_KEY not set");
    return;
  }

  // Load classified posts
  if (!fs.existsSync(CLASSIFIED_FILE)) {
    console.log(`❌ No classified file found: ${CLASSIFIED_FILE}`);
    return;
  }

  const posts = JSON.parse(fs.readFileSync(CLASSIFIED_FILE, "utf-8"));
  console.log(`Loaded ${posts.length} classified posts`);

  // Filter posts with good potential or high engagement
  // Sort by comment count to prioritize posts with more comments
  const candidatePosts = posts
    .filter((p: any) => p.classification && p.commentCount >= 10)
    .sort((a: any, b: any) => b.commentCount - a.commentCount);
  console.log(`Found ${candidatePosts.length} candidate posts (comments >= 10), sorted by comment count`);

  // Limit for POC
  const postsToAnalyze = candidatePosts.slice(0, 20);
  console.log(`Analyzing comments for top ${postsToAnalyze.length} posts...\n`);

  const analyzer = new CommentAnalyzer();
  await analyzer.init();

  const postsWithComments: PostWithComments[] = [];

  try {
    for (let i = 0; i < postsToAnalyze.length; i++) {
      const post = postsToAnalyze[i];
      console.log(`\n[${i + 1}/${postsToAnalyze.length}] ${post.displayTitle.slice(0, 40)}...`);
      console.log(`  Post potential: ${post.classification.conversion_potential}`);

      // Fetch comments
      const comments = await analyzer.fetchComments(post.noteId, post.displayTitle);

      if (comments.length === 0) {
        console.log(`  No comments found, skipping`);
        continue;
      }

      // Analyze each comment (limit to top 15)
      const commentsToAnalyze = comments.slice(0, 15);
      console.log(`  Analyzing ${commentsToAnalyze.length} comments...`);

      let prospectCount = 0;
      let maxPotential = 0;

      for (const comment of commentsToAnalyze) {
        const classification = await analyzer.classifyComment(comment);
        if (classification) {
          comment.classification = classification;
          if (classification.is_prospect) {
            prospectCount++;
            console.log(`    💬 "${comment.content.slice(0, 30)}..." → ${classification.purchase_potential} (${classification.reason})`);
          }
          maxPotential = Math.max(maxPotential, classification.purchase_potential);
        }
        await new Promise(r => setTimeout(r, 500)); // Rate limit
      }

      const combinedPotential = analyzer.calculateCombinedPotential(
        post.classification.conversion_potential,
        maxPotential
      );

      postsWithComments.push({
        noteId: post.noteId,
        displayTitle: post.displayTitle,
        authorName: post.user?.nickname || "Unknown",
        postPotential: post.classification.conversion_potential,
        comments: commentsToAnalyze.filter(c => c.classification?.is_prospect),
        commentProspectCount: prospectCount,
        maxCommentPotential: maxPotential,
        combinedPotential,
      });

      console.log(`  📊 Prospects in comments: ${prospectCount}, Max comment potential: ${maxPotential}`);
      console.log(`  🎯 Combined potential: ${post.classification.conversion_potential} → ${combinedPotential}`);

      // Delay between posts
      await new Promise(r => setTimeout(r, 2000));
    }
  } finally {
    await analyzer.close();
  }

  // Save results
  fs.writeFileSync(COMMENTS_FILE, JSON.stringify(postsWithComments, null, 2));
  console.log(`\n💾 Saved to: ${COMMENTS_FILE}`);

  // Summary
  const postsWithProspects = postsWithComments.filter(p => p.commentProspectCount > 0);
  const boostedPosts = postsWithComments.filter(p => p.combinedPotential > p.postPotential);

  console.log("\n" + "=".repeat(60));
  console.log("📊 Comment Analysis Results:");
  console.log("=".repeat(60));
  console.log(`  Posts analyzed: ${postsWithComments.length}`);
  console.log(`  Posts with prospect comments: ${postsWithProspects.length}`);
  console.log(`  Posts with boosted potential: ${boostedPosts.length}`);

  if (postsWithProspects.length > 0) {
    console.log("\n🌟 Posts with High-Potential Commenters:");
    postsWithProspects
      .sort((a, b) => b.combinedPotential - a.combinedPotential)
      .slice(0, 10)
      .forEach((p, i) => {
        console.log(`  ${i + 1}. [${p.combinedPotential.toFixed(2)}] ${p.displayTitle.slice(0, 40)}...`);
        console.log(`     ${p.commentProspectCount} prospect comment(s)`);
        p.comments.filter(c => c.classification?.is_prospect).slice(0, 2).forEach(c => {
          console.log(`     💬 @${c.authorName}: "${c.content.slice(0, 30)}..."`);
        });
      });
  }

  console.log("=".repeat(60));
}

main();
