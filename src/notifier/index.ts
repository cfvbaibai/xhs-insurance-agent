/**
 * Notification orchestration module for XHS Insurance Agent
 * Handles lead notification sending, deduplication, and status tracking
 *
 * This is the main entry point for the notification module.
 * Other modules should import from this file.
 */

import { randomUUID } from 'crypto';
import type { Lead, Post, Comment, Notification } from '../storage/models.js';
import { getConfig } from '../config/index.js';
import { getDatabase } from '../storage/database.js';
import * as feishu from './feishu.js';
import * as templates from './templates.js';
import logger from '../utils/logger.js';

/**
 * Result of sending notifications for leads
 */
export interface NotificationResult {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  details: Array<{
    leadId: string;
    status: 'sent' | 'failed' | 'skipped';
    receiverCount: number;
    error?: string;
  }>;
}

/**
 * Lead with full data for notification
 */
export interface LeadNotificationData {
  lead: Lead;
  post: Post | null;
  comments: Comment[];
}

/**
 * Check if a lead meets the notification thresholds
 * @param lead - Lead to check
 * @param config - Configuration with thresholds
 * @returns true if lead should be notified
 */
export function shouldNotifyLead(lead: Lead, config = getConfig()): boolean {
  const thresholds = config.notification.leadThreshold;

  if (lead.combined_potential < thresholds.minPotential) {
    return false;
  }

  if (lead.prospect_count < thresholds.minProspectCount) {
    return false;
  }

  return true;
}

/**
 * Check if a lead has already been notified
 * @param leadId - Lead ID to check
 * @returns true if lead was already notified
 */
export function isLeadAlreadyNotified(leadId: string): boolean {
  const db = getDatabase();
  const lead = db.getRecentLeads(1, 'notified').find(l => l.id === leadId);
  return !!lead;
}

/**
 * Send notifications for a single lead
 * @param data - Lead notification data
 * @returns true if notification was sent successfully
 */
async function notifySingleLead(data: LeadNotificationData): Promise<boolean> {
  const message = templates.buildLeadMessage(data.lead, data.post, data.comments);
  const successCount = await feishu.sendToAllReceivers(message);

  return successCount > 0;
}

/**
 * Send a batch notification for multiple leads
 * @param leads - Array of lead notification data
 * @returns true if notification was sent successfully
 */
async function notifyBatchLeads(leads: LeadNotificationData[]): Promise<boolean> {
  const batchSize = getConfig().notification.batchSize;

  // Process leads in batches
  for (let i = 0; i < leads.length; i += batchSize) {
    const batch = leads.slice(i, i + batchSize);
    const message = templates.buildBatchNotificationMessage(batch);
    await feishu.sendToAllReceivers(message);

    logger.info('notifier', 'Sent batch notification', {
      batchStart: i,
      batchSize: batch.length,
    });
  }

  return true;
}

/**
 * Save notification records to database
 * @param leadId - Lead ID
 * @param receiverCount - Number of receivers notified
 */
function saveNotificationRecords(leadId: string, receiverCount: number): void {
  const db = getDatabase();
  const config = getFeishuReceiverIds();

  for (const receiverId of config) {
    const notification: Notification = {
      id: randomUUID(),
      lead_id: leadId,
      receiver_id: receiverId,
      sent_at: new Date(),
      status: 'sent',
    };

    db.saveNotification(notification);
  }
}

/**
 * Get Feishu receiver IDs from environment
 */
function getFeishuReceiverIds(): string[] {
  const receiverIdsStr = process.env.FEISHU_RECEIVER_IDS || '';
  return receiverIdsStr
    .split(',')
    .map(id => id.trim())
    .filter(id => id.length > 0);
}

/**
 * Send lead notifications with deduplication and threshold checking
 * @param leads - Array of lead notification data
 * @param useBatch - Whether to use batch notification mode
 * @returns Notification result summary
 */
export async function sendLeadNotifications(
  leads: LeadNotificationData[],
  useBatch: boolean = false
): Promise<NotificationResult> {
  const config = getConfig();
  const result: NotificationResult = {
    total: leads.length,
    sent: 0,
    failed: 0,
    skipped: 0,
    details: [],
  };

  // Check if notifications are enabled
  if (!config.notification.enabled) {
    logger.info('notifier', 'Notifications disabled, skipping');
    result.details = leads.map(l => ({
      leadId: l.lead.id,
      status: 'skipped' as const,
      receiverCount: 0,
      error: 'Notifications disabled',
    }));
    result.skipped = leads.length;
    return result;
  }

  // Check if Feishu is configured
  if (!feishu.isFeishuConfigured()) {
    logger.warn('notifier', 'Feishu not configured, skipping notifications');
    result.details = leads.map(l => ({
      leadId: l.lead.id,
      status: 'skipped' as const,
      receiverCount: 0,
      error: 'Feishu not configured',
    }));
    result.skipped = leads.length;
    return result;
  }

  logger.info('notifier', 'Processing lead notifications', {
    totalLeads: leads.length,
    useBatch,
  });

  // Filter leads that meet thresholds
  const eligibleLeads = leads.filter(data => shouldNotifyLead(data.lead, config));

  logger.info('notifier', 'Filtered leads by threshold', {
    original: leads.length,
    eligible: eligibleLeads.length,
    threshold: config.notification.leadThreshold,
  });

  if (eligibleLeads.length === 0) {
    return result;
  }

  // Process leads
  if (useBatch && eligibleLeads.length > 1) {
    // Batch mode: send all leads in a single message
    try {
      await notifyBatchLeads(eligibleLeads);

      // Mark all leads as notified and save records
      for (const data of eligibleLeads) {
        const db = getDatabase();
        db.markLeadNotified(data.lead.id);
        saveNotificationRecords(data.lead.id, getFeishuReceiverIds().length);

        result.sent++;
        result.details.push({
          leadId: data.lead.id,
          status: 'sent',
          receiverCount: getFeishuReceiverIds().length,
        });
      }

      logger.info('notifier', 'Batch notification completed', {
        sent: result.sent,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('notifier', 'Batch notification failed', errorMessage);

      for (const data of eligibleLeads) {
        result.failed++;
        result.details.push({
          leadId: data.lead.id,
          status: 'failed',
          receiverCount: 0,
          error: errorMessage,
        });
      }
    }
  } else {
    // Individual mode: send each lead separately
    for (const data of eligibleLeads) {
      // Check deduplication
      if (config.notification.deduplication.enabled && isLeadAlreadyNotified(data.lead.id)) {
        logger.info('notifier', 'Lead already notified, skipping', {
          leadId: data.lead.id,
        });
        result.skipped++;
        result.details.push({
          leadId: data.lead.id,
          status: 'skipped',
          receiverCount: 0,
          error: 'Already notified',
        });
        continue;
      }

      try {
        const success = await notifySingleLead(data);

        if (success) {
          const db = getDatabase();
          db.markLeadNotified(data.lead.id);
          saveNotificationRecords(data.lead.id, getFeishuReceiverIds().length);

          result.sent++;
          result.details.push({
            leadId: data.lead.id,
            status: 'sent',
            receiverCount: getFeishuReceiverIds().length,
          });

          logger.info('notifier', 'Lead notification sent', {
            leadId: data.lead.id,
            potential: data.lead.combined_potential,
          });
        } else {
          result.failed++;
          result.details.push({
            leadId: data.lead.id,
            status: 'failed',
            receiverCount: 0,
            error: 'Failed to send to Feishu',
          });
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error('notifier', 'Lead notification failed', errorMessage, {
          leadId: data.lead.id,
        });

        result.failed++;
        result.details.push({
          leadId: data.lead.id,
          status: 'failed',
          receiverCount: 0,
          error: errorMessage,
        });
      }
    }
  }

  logger.info('notifier', 'Notification processing completed', {
    total: result.total,
    sent: result.sent,
    failed: result.failed,
    skipped: result.skipped,
  });

  return result;
}

/**
 * Send a daily digest notification
 * @param stats - Daily statistics
 * @returns true if notification was sent successfully
 */
export async function sendDailyDigest(stats: {
  leadsDiscovered: number;
  postsAnalyzed: number;
  commentsClassified: number;
  topLeads: Array<{ lead: Lead; post: Post | null }>;
}): Promise<boolean> {
  const config = getConfig();

  if (!config.notification.enabled) {
    logger.info('notifier', 'Notifications disabled, skipping daily digest');
    return false;
  }

  if (!feishu.isFeishuConfigured()) {
    logger.warn('notifier', 'Feishu not configured, skipping daily digest');
    return false;
  }

  try {
    const message = templates.buildDailyDigestMessage(stats);
    const successCount = await feishu.sendToAllReceivers(message);

    logger.info('notifier', 'Daily digest sent', {
      successCount,
      leadsDiscovered: stats.leadsDiscovered,
    });

    return successCount > 0;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error('notifier', 'Failed to send daily digest', errorMessage);
    return false;
  }
}

/**
 * Send an error alert notification
 * @param error - Error details
 * @returns true if notification was sent successfully
 */
export async function sendErrorAlert(error: {
  component: string;
  message: string;
  timestamp: Date;
}): Promise<boolean> {
  const config = getConfig();

  if (!config.notification.enabled) {
    return false;
  }

  if (!feishu.isFeishuConfigured()) {
    return false;
  }

  try {
    const message = templates.buildErrorAlertMessage(error);
    const successCount = await feishu.sendToAllReceivers(message);

    logger.info('notifier', 'Error alert sent', {
      successCount,
      component: error.component,
    });

    return successCount > 0;
  } catch (err) {
    // Don't log error for error alerts to avoid infinite loops
    return false;
  }
}

// Export all sub-modules
export { feishu, templates };
