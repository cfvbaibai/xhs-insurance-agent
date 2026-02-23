/**
 * POC 3 (Alternative): Feishu App Notification for High-Potential Insurance Leads
 * Sends Feishu messages when high-conversion-potential posts are found
 * Uses Feishu App API (not webhook) for more flexibility
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CLASSIFIED_FILE = path.join(__dirname, "..", "data", "classified.json");

// Feishu configuration from environment
const FEISHU_APP_ID = process.env.FEISHU_APP_ID || "";
const FEISHU_APP_SECRET = process.env.FEISHU_APP_SECRET || "";
const FEISHU_RECEIVER_IDS = (process.env.FEISHU_RECEIVER_IDS || "")
  .split(",")
  .map((id) => id.trim())
  .filter((id) => id.length > 0);
const FEISHU_RECEIVER_TYPE = process.env.FEISHU_RECEIVER_TYPE || "open_id";

// Threshold for high-potential leads
const CONVERSION_THRESHOLD = 0.5; // Lowered to include more leads
const TOP_N_LEADS = 10; // Send top N leads instead of just threshold-based

// Feishu API endpoints
const FEISHU_BASE_URL = "https://open.feishu.cn/open-apis";
const TOKEN_URL = `${FEISHU_BASE_URL}/auth/v3/tenant_access_token/internal/`;
const MESSAGE_URL = `${FEISHU_BASE_URL}/im/v1/messages`;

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

interface ClassifiedPost {
  id: string;
  noteId: string;
  displayTitle: string;
  type: string;
  likedCount: number;
  commentCount: number;
  collectedCount: number;
  user?: { nickname: string; userId: string };
  classification?: ClassificationResult;
  classificationError?: string;
}

interface FeishuTokenResponse {
  code: number;
  msg: string;
  tenant_access_token?: string;
  expire?: number;
}

interface FeishuMessageResponse {
  code: number;
  msg: string;
  data?: {
    message_id: string;
  };
}

async function getTenantAccessToken(): Promise<string | null> {
  if (!FEISHU_APP_ID || !FEISHU_APP_SECRET) {
    console.log("❌ Missing FEISHU_APP_ID or FEISHU_APP_SECRET");
    return null;
  }

  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        app_id: FEISHU_APP_ID,
        app_secret: FEISHU_APP_SECRET,
      }),
    });

    const data: FeishuTokenResponse = await response.json();

    if (data.code !== 0 || !data.tenant_access_token) {
      console.log(`❌ Failed to get token: ${data.msg} (code: ${data.code})`);
      return null;
    }

    console.log("✅ Got tenant access token");
    return data.tenant_access_token;
  } catch (error) {
    console.log(`❌ Token request failed: ${error}`);
    return null;
  }
}

function formatPostForFeishu(post: ClassifiedPost): string {
  const c = post.classification!;
  const attitude = c.attitude || "unknown";
  const attitudeLabel =
    attitude === "positive"
      ? "✅积极"
      : attitude === "neutral"
        ? "➖中性"
        : attitude === "negative"
          ? "❌消极"
          : "❓未知";
  const positiveSignals =
    c.positive_signals && c.positive_signals.length > 0
      ? c.positive_signals.join(", ")
      : "无";

  return `📌 **${post.displayTitle}**
   用户: ${post.user?.nickname || "未知"}
   互动: ${post.likedCount}赞 ${post.commentCount}评 ${post.collectedCount}藏
   态度: ${attitudeLabel} | 意图: ${c.intent} | 转化潜力: ${c.conversion_potential.toFixed(2)}
   正面信号: ${positiveSignals}
   总结: ${c.summary}
   链接: [查看原文](https://www.xiaohongshu.com/explore/${post.noteId})`;
}

function buildFeishuMessage(receiverId: string, leads: ClassifiedPost[]): object {
  const postList = leads.map(formatPostForFeishu).join("\n\n---\n\n");

  // Using interactive card for better formatting
  return {
    receive_id: receiverId,
    content: JSON.stringify({
      zh_cn: {
        title: `[保险线索] 发现 ${leads.length} 条高潜力客户`,
        content: [
          [
            {
              tag: "text",
              text: `发现 ${leads.length} 条高转化潜力内容，建议尽快跟进：\n\n`,
            },
          ],
          [
            {
              tag: "text",
              text: postList,
            },
          ],
          [
            {
              tag: "text",
              text: `\n---\n此消息由 XHS Insurance Agent 自动发送\n时间: ${new Date().toLocaleString("zh-CN")}`,
            },
          ],
        ],
      },
    }),
    msg_type: "post",
  };
}

function buildTextMessage(receiverId: string, leads: ClassifiedPost[]): object {
  const postList = leads
    .map((p) => {
      const c = p.classification!;
      return `📌 ${p.displayTitle}
   用户: ${p.user?.nickname || "未知"}
   互动: ${p.likedCount}赞 ${p.commentCount}评
   潜力: ${c.conversion_potential.toFixed(2)} | 态度: ${c.attitude || "未知"}
   链接: https://www.xiaohongshu.com/explore/${p.noteId}`;
    })
    .join("\n\n");

  return {
    receive_id: receiverId,
    content: JSON.stringify({
      text: `【保险线索通知】

发现 ${leads.length} 条高转化潜力内容，建议尽快跟进：

${postList}

---
此消息由 XHS Insurance Agent 自动发送
时间: ${new Date().toLocaleString("zh-CN")}`,
    }),
    msg_type: "text",
  };
}

async function sendMessage(
  token: string,
  receiverId: string,
  leads: ClassifiedPost[]
): Promise<boolean> {
  const messageBody = buildTextMessage(receiverId, leads);

  try {
    const response = await fetch(
      `${MESSAGE_URL}?receive_id_type=${encodeURIComponent(FEISHU_RECEIVER_TYPE)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(messageBody),
      }
    );

    const data: FeishuMessageResponse = await response.json();

    if (data.code !== 0) {
      console.log(`❌ Failed to send message: ${data.msg} (code: ${data.code})`);
      return false;
    }

    console.log(`✅ Message sent to ${receiverId.slice(0, 15)}... (ID: ${data.data?.message_id})`);
    return true;
  } catch (error) {
    console.log(`❌ Message request failed: ${error}`);
    return false;
  }
}

function generatePreview(leads: ClassifiedPost[]): void {
  console.log("\n📱 Feishu Message Preview:");
  console.log("=".repeat(60));
  console.log(`Receivers: ${FEISHU_RECEIVER_IDS.length} target(s)`);
  console.log(`Receiver Type: ${FEISHU_RECEIVER_TYPE}`);
  console.log("=".repeat(60));
  console.log("\n高潜力线索列表:\n");

  for (const post of leads) {
    const c = post.classification!;
    const attitude = c.attitude || "unknown";
    const attitudeEmoji =
      attitude === "positive"
        ? "✅"
        : attitude === "neutral"
          ? "➖"
          : attitude === "negative"
            ? "❌"
            : "❓";
    console.log(`📌 ${post.displayTitle.slice(0, 40)}...`);
    console.log(
      `   态度: ${attitudeEmoji}${attitude} | 意图: ${c.intent} | 潜力: ${c.conversion_potential.toFixed(2)}`
    );
    if (c.positive_signals && c.positive_signals.length > 0) {
      console.log(`   正面信号: ${c.positive_signals.join(", ")}`);
    }
    console.log(
      `   链接: https://www.xiaohongshu.com/explore/${post.noteId}`
    );
    console.log("");
  }
}

async function main() {
  console.log("=".repeat(50));
  console.log("POC 3 (Feishu): High-Potential Leads Notification");
  console.log("=".repeat(50));

  // Validate configuration
  if (!FEISHU_APP_ID || !FEISHU_APP_SECRET || FEISHU_RECEIVER_IDS.length === 0) {
    console.log("❌ Missing Feishu configuration. Please set:");
    console.log("   FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_RECEIVER_IDS");
    console.log("\n   You can set these in .env file or environment variables");
    return;
  }

  // Load classified posts
  if (!fs.existsSync(CLASSIFIED_FILE)) {
    console.log(`❌ Classified file not found: ${CLASSIFIED_FILE}`);
    console.log("Please run POC 2 first (pnpm poc:classify)");
    return;
  }

  const posts: ClassifiedPost[] = JSON.parse(
    fs.readFileSync(CLASSIFIED_FILE, "utf-8")
  );
  console.log(`Loaded ${posts.length} classified posts`);

  // Filter high-potential leads - get top N by conversion potential
  const sortedPosts = posts
    .filter((p) => p.classification && p.classification.conversion_potential >= CONVERSION_THRESHOLD)
    .sort((a, b) => b.classification!.conversion_potential - a.classification!.conversion_potential);

  const highPotentialLeads = sortedPosts.slice(0, TOP_N_LEADS);

  console.log(
    `Found ${sortedPosts.length} leads above threshold ${CONVERSION_THRESHOLD}, sending top ${highPotentialLeads.length}`
  );

  if (highPotentialLeads.length === 0) {
    console.log("No high-potential leads to notify");
    return;
  }

  // Show preview
  generatePreview(highPotentialLeads);

  // Get access token
  console.log("\nAuthenticating with Feishu...");
  const token = await getTenantAccessToken();
  if (!token) {
    console.log("❌ Authentication failed");
    return;
  }

  // Send message to all receivers
  console.log("\nSending notifications...");
  let successCount = 0;
  for (const receiverId of FEISHU_RECEIVER_IDS) {
    const sent = await sendMessage(token, receiverId, highPotentialLeads);
    if (sent) successCount++;
  }

  console.log("\n" + "=".repeat(50));
  console.log("POC 3 (Feishu) Results:");
  console.log(`  Total posts: ${posts.length}`);
  console.log(`  High-potential leads: ${highPotentialLeads.length}`);
  console.log(`  Messages sent: ${successCount}/${FEISHU_RECEIVER_IDS.length}`);
  console.log("=".repeat(50));
}

main();
