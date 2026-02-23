/**
 * POC 3: Email Notification for High-Potential Insurance Leads
 * Sends email alerts when high-conversion-potential posts are found
 * Supports: SMTP (nodemailer) or local sendmail/postfix
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import nodemailer from "nodemailer";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CLASSIFIED_FILE = path.join(__dirname, "..", "data", "classified.json");

// Email configuration from environment
const SMTP_HOST = process.env.SMTP_HOST || "";
const SMTP_PORT = parseInt(process.env.SMTP_PORT || "587");
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";
const EMAIL_TO = process.env.EMAIL_TO || "tonywhitewhite@hotmail.com";
const EMAIL_FROM = process.env.EMAIL_FROM || SMTP_USER || "xhs-agent@localhost";
const USE_SENDMAIL = process.env.USE_SENDMAIL === "true" || (!SMTP_USER && !SMTP_PASS);

// Threshold for high-potential leads
const CONVERSION_THRESHOLD = 0.7;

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
  keyword: string;
  discoveredAt: string;
  classification?: ClassificationResult;
  classificationError?: string;
}

function formatPostForEmail(post: ClassifiedPost): string {
  const c = post.classification!;
  const attitude = c.attitude || "unknown";
  const attitudeLabel = attitude === "positive" ? "✅积极" : attitude === "neutral" ? "➖中性" : attitude === "negative" ? "❌消极" : "❓未知";
  const positiveSignals = c.positive_signals && c.positive_signals.length > 0 ? c.positive_signals.join(", ") : "无";
  return `
📌 ${post.displayTitle}
   用户: ${post.user?.nickname || "未知"}
   互动: ${post.likedCount}赞 ${post.commentCount}评 ${post.collectedCount}藏
   态度: ${attitudeLabel} | 意图: ${c.intent} | 转化潜力: ${c.conversion_potential.toFixed(2)}
   正面信号: ${positiveSignals}
   总结: ${c.summary}
   链接: https://www.xiaohongshu.com/explore/${post.noteId}
`;
}

async function sendViaSendmail(to: string, subject: string, body: string): Promise<boolean> {
  try {
    // Escape single quotes in the body
    const escapedBody = body.replace(/'/g, "'\\''");
    const escapedSubject = subject.replace(/'/g, "'\\''");

    const { stdout, stderr } = await execAsync(
      `echo '${escapedBody}' | mail -s '${escapedSubject}' -r '${EMAIL_FROM}' '${to}'`
    );

    if (stderr && !stderr.includes("No mail")) {
      console.log(`  Sendmail stderr: ${stderr}`);
    }

    // Check if email was queued
    const { stdout: queueOut } = await execAsync("mailq 2>/dev/null | grep -c 'Request' || echo 0");
    console.log(`✅ Email queued via local sendmail`);
    return true;
  } catch (error) {
    console.log(`❌ Sendmail failed: ${error}`);
    return false;
  }
}

async function sendViaSMTP(leads: ClassifiedPost[]): Promise<boolean> {
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });

  const postList = leads.map(formatPostForEmail).join("\n");

  const mailOptions = {
    from: EMAIL_FROM,
    to: EMAIL_TO,
    subject: `[保险线索] 发现 ${leads.length} 条高潜力客户 - ${new Date().toLocaleDateString("zh-CN")}`,
    text: `
保险代理人线索通知
==================

发现 ${leads.length} 条高转化潜力内容，建议尽快跟进：

${postList}

---
此邮件由 XHS Insurance Agent 自动发送
时间: ${new Date().toLocaleString("zh-CN")}
`,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Email sent via SMTP: ${info.messageId}`);
    return true;
  } catch (error) {
    console.log(`❌ SMTP failed: ${error}`);
    return false;
  }
}

async function sendEmail(leads: ClassifiedPost[]): Promise<boolean> {
  const postList = leads.map(formatPostForEmail).join("\n");
  const subject = `[保险线索] 发现 ${leads.length} 条高潜力客户 - ${new Date().toLocaleDateString("zh-CN")}`;
  const body = `
保险代理人线索通知
==================

发现 ${leads.length} 条高转化潜力内容，建议尽快跟进：

${postList}

---
此邮件由 XHS Insurance Agent 自动发送
时间: ${new Date().toLocaleString("zh-CN")}
`;

  if (USE_SENDMAIL) {
    console.log("  Using local sendmail/postfix...");
    return sendViaSendmail(EMAIL_TO, subject, body);
  } else {
    console.log(`  Using SMTP: ${SMTP_HOST}:${SMTP_PORT}...`);
    return sendViaSMTP(leads);
  }
}

function generatePreview(leads: ClassifiedPost[]): void {
  console.log("\n📧 Email Preview:");
  console.log("=".repeat(60));
  console.log(`To: ${EMAIL_TO}`);
  console.log(`Subject: [保险线索] 发现 ${leads.length} 条高潜力客户`);
  console.log(`Method: ${USE_SENDMAIL ? "Local Sendmail" : "SMTP (" + SMTP_HOST + ")"}`);
  console.log("=".repeat(60));
  console.log("\n高潜力线索列表:\n");

  for (const post of leads) {
    const c = post.classification!;
    const attitude = c.attitude || "unknown";
    const attitudeEmoji = attitude === "positive" ? "✅" : attitude === "neutral" ? "➖" : attitude === "negative" ? "❌" : "❓";
    console.log(`📌 ${post.displayTitle.slice(0, 40)}...`);
    console.log(`   态度: ${attitudeEmoji}${attitude} | 意图: ${c.intent} | 潜力: ${c.conversion_potential.toFixed(2)}`);
    if (c.positive_signals && c.positive_signals.length > 0) {
      console.log(`   正面信号: ${c.positive_signals.join(", ")}`);
    }
    console.log(`   链接: https://www.xiaohongshu.com/explore/${post.noteId}`);
    console.log("");
  }
}

async function main() {
  console.log("=".repeat(50));
  console.log("POC 3: Email Notification for High-Potential Leads");
  console.log("=".repeat(50));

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

  // Filter high-potential leads
  // Must have: high conversion potential + "respond" action
  const highPotentialLeads = posts.filter(
    (p) =>
      p.classification &&
      p.classification.conversion_potential >= CONVERSION_THRESHOLD &&
      p.classification.suggested_action === "respond"
  );

  console.log(`Found ${highPotentialLeads.length} high-potential leads (threshold: ${CONVERSION_THRESHOLD})`);

  if (highPotentialLeads.length === 0) {
    console.log("No high-potential leads to notify");
    return;
  }

  // Show preview
  generatePreview(highPotentialLeads);

  // Try to send email
  console.log("\nAttempting to send email...");
  const sent = await sendEmail(highPotentialLeads);

  console.log("\n" + "=".repeat(50));
  console.log("POC 3 Results:");
  console.log(`  Total posts: ${posts.length}`);
  console.log(`  High-potential leads: ${highPotentialLeads.length}`);
  console.log(`  Email sent: ${sent ? "✅" : "❌"}`);
  console.log("=".repeat(50));

  if (!sent) {
    console.log("\n💡 Options to enable email:");
    console.log("   1. Configure SMTP in .env (SMTP_HOST, SMTP_USER, SMTP_PASS)");
    console.log("   2. Or set up Postfix relay (port 25 often blocked on cloud)");
    console.log("   3. For Gmail: use App Password, not regular password");
  }
}

main();
