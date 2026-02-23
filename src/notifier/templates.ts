/**
 * Message formatting templates for Feishu notifications
 * Builds formatted messages according to RELEASE-PLAN.md section 6.1
 */

import type { Post, Comment, Lead } from '../storage/models.js';

/**
 * Format emoji stars based on potential score
 */
function formatPotentialStars(potential: number): string {
  const stars = Math.round(potential * 5);
  return '⭐'.repeat(stars) + '☆'.repeat(5 - stars);
}

/**
 * Format a single lead message according to the template
 * Template from RELEASE-PLAN.md section 6.1
 */
export function buildLeadMessage(
  lead: Lead,
  post: Post | null,
  comments: Comment[]
): string {
  if (!post) {
    return `❌ Lead ${lead.id} (missing post data)`;
  }

  const prospectComments = comments.filter(c => c.is_prospect);
  const topProspects = prospectComments.slice(0, 5);

  // Header
  let message = `【保险线索通知】🔴 高潜力客户发现\n\n`;
  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  // Post info
  message += `📌 帖子：${post.title}\n`;
  message += `👤 作者：${post.author_name}\n`;
  message += `📊 互动：👍 ${post.like_count} 💬 ${post.comment_count} ⭐ ${post.collect_count}\n`;
  message += `🔗 ${post.post_url}\n\n`;

  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  // Prospects
  message += `💬 发现 ${prospectComments.length} 位潜在客户：\n\n`;

  if (topProspects.length === 0) {
    message += `  (无详细评论信息)\n\n`;
  } else {
    for (let i = 0; i < topProspects.length; i++) {
      const comment = topProspects[i];
      const numEmoji = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'][i] || '🔹';
      const stars = formatPotentialStars(comment.purchase_potential);

      message += `${numEmoji} @${comment.author_name}\n`;
      message += `   "${comment.content.slice(0, 50)}${comment.content.length > 50 ? '...' : ''}"\n`;
      message += `   购买意向：${stars} (${comment.purchase_potential.toFixed(2)})\n\n`;
    }
  }

  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  // Footer
  const discoveredAt = new Date(lead.created_at).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  message += `⏰ 发现时间：${discoveredAt}\n`;
  message += `🤖 XHS Insurance Agent\n`;
  message += `📊 综合潜力：${lead.combined_potential.toFixed(2)} | 潜在客户数：${lead.prospect_count}`;

  return message;
}

/**
 * Build a batch notification message for multiple leads
 */
export function buildBatchNotificationMessage(
  leads: Array<{ lead: Lead; post: Post | null; comments: Comment[] }>
): string {
  if (leads.length === 0) {
    return '【保险线索通知】暂无新线索';
  }

  let message = `【保险线索通知】发现 ${leads.length} 个高潜力帖子\n\n`;
  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  for (let i = 0; i < leads.length; i++) {
    const { lead, post, comments } = leads[i];
    const prospectCount = comments.filter(c => c.is_prospect).length;

    if (post) {
      message += `${i + 1}. [${lead.combined_potential.toFixed(2)}] ${post.title.slice(0, 40)}...\n`;
      message += `   👤 ${post.author_name} | 👍 ${post.like_count} 💬 ${post.comment_count}\n`;
      message += `   🎯 ${prospectCount} 位潜在客户\n`;
      message += `   🔗 ${post.post_url}\n\n`;
    } else {
      message += `${i + 1}. [${lead.combined_potential.toFixed(2)}] (帖子数据缺失)\n`;
      message += `   🎯 ${prospectCount} 位潜在客户\n\n`;
    }
  }

  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
  message += `⏰ 发现时间：${new Date().toLocaleString('zh-CN')}\n`;
  message += `🤖 XHS Insurance Agent`;

  return message;
}

/**
 * Build a simple text notification for a single lead
 */
export function buildSimpleLeadMessage(
  lead: Lead,
  post: Post | null,
  comments: Comment[]
): string {
  if (!post) {
    return `❌ 线索 ${lead.id} (帖子数据缺失)`;
  }

  const prospectCount = comments.filter(c => c.is_prospect).length;

  let message = `【保险线索】\n\n`;
  message += `📌 ${post.title}\n`;
  message += `👤 ${post.author_name}\n`;
  message += `📊 👍 ${post.like_count} 💬 ${post.comment_count}\n`;
  message += `🎯 ${prospectCount} 位潜在客户\n`;
  message += `⭐ 潜力评分：${lead.combined_potential.toFixed(2)}\n`;
  message += `🔗 ${post.post_url}\n\n`;

  // Add top 3 prospect comments
  const topProspects = comments.filter(c => c.is_prospect).slice(0, 3);
  if (topProspects.length > 0) {
    message += `高潜评论：\n`;
    for (const comment of topProspects) {
      message += `  @${comment.author_name}: "${comment.content.slice(0, 40)}..."\n`;
    }
  }

  return message;
}

/**
 * Build a daily digest message
 */
export function buildDailyDigestMessage(
  stats: {
    leadsDiscovered: number;
    postsAnalyzed: number;
    commentsClassified: number;
    topLeads: Array<{ lead: Lead; post: Post | null }>;
  }
): string {
  let message = `【保险线索日报】${new Date().toLocaleDateString('zh-CN')}\n\n`;
  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  message += `📊 今日统计：\n`;
  message += `  • 分析帖子：${stats.postsAnalyzed} 篇\n`;
  message += `  • 分类评论：${stats.commentsClassified} 条\n`;
  message += `  • 发现线索：${stats.leadsDiscovered} 条\n\n`;

  if (stats.topLeads.length > 0) {
    message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    message += `🌟 今日 Top 线索：\n\n`;

    for (let i = 0; i < Math.min(5, stats.topLeads.length); i++) {
      const { lead, post } = stats.topLeads[i];
      if (post) {
        message += `${i + 1}. [${lead.combined_potential.toFixed(2)}] ${post.title.slice(0, 35)}...\n`;
        message += `   👍 ${post.like_count} | 🎯 ${lead.prospect_count} 位潜在客户\n`;
        message += `   🔗 ${post.post_url}\n\n`;
      }
    }
  }

  message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
  message += `🤖 XHS Insurance Agent\n`;
  message += `⏰ 生成时间：${new Date().toLocaleString('zh-CN')}`;

  return message;
}

/**
 * Build an error alert message
 */
export function buildErrorAlertMessage(error: {
  component: string;
  message: string;
  timestamp: Date;
}): string {
  return `【系统警报】${error.component} 发生错误\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `❌ 错误信息：${error.message}\n` +
    `⏰ 发生时间：${error.timestamp.toLocaleString('zh-CN')}\n` +
    `🔧 组件：${error.component}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🤖 XHS Insurance Agent`;
}
