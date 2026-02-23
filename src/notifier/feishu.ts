/**
 * Feishu API Integration for XHS Insurance Agent
 * Handles authentication and message sending to Feishu
 *
 * API endpoints:
 * - Token: https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal/
 * - Message: https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type={type}
 */

import logger from '../utils/logger.js';

const FEISHU_TOKEN_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal/';
const FEISHU_MESSAGE_URL = 'https://open.feishu.cn/open-apis/im/v1/messages';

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

/**
 * Feishu notification configuration
 */
export interface FeishuConfig {
  appId: string;
  appSecret: string;
  receiverIds: string[];
  receiverType: string;
}

/**
 * Get Feishu configuration from environment variables
 */
export function getFeishuConfig(): FeishuConfig {
  const appId = process.env.FEISHU_APP_ID || '';
  const appSecret = process.env.FEISHU_APP_SECRET || '';
  const receiverIdsStr = process.env.FEISHU_RECEIVER_IDS || '';
  const receiverType = process.env.FEISHU_RECEIVER_TYPE || 'open_id';

  if (!appId || !appSecret) {
    logger.warn('feishu', 'Feishu credentials not configured', {
      hasAppId: !!appId,
      hasAppSecret: !!appSecret,
    });
  }

  const receiverIds = receiverIdsStr
    .split(',')
    .map(id => id.trim())
    .filter(id => id.length > 0);

  return {
    appId,
    appSecret,
    receiverIds,
    receiverType,
  };
}

/**
 * Get tenant access token for Feishu API
 * @returns Tenant access token or null if failed
 */
export async function getTenantAccessToken(): Promise<string | null> {
  const config = getFeishuConfig();

  if (!config.appId || !config.appSecret) {
    logger.error('feishu', 'Missing FEISHU_APP_ID or FEISHU_APP_SECRET');
    return null;
  }

  try {
    logger.info('feishu', 'Requesting tenant access token');

    const response = await fetch(FEISHU_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        app_id: config.appId,
        app_secret: config.appSecret,
      }),
    });

    const data: FeishuTokenResponse = await response.json();

    if (data.code !== 0 || !data.tenant_access_token) {
      logger.error('feishu', 'Failed to get tenant access token', data.msg, {
        code: data.code,
        msg: data.msg,
      });
      return null;
    }

    logger.info('feishu', 'Successfully obtained tenant access token', {
      expiresIn: data.expire,
    });

    return data.tenant_access_token;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error('feishu', 'Token request failed', errorMessage);
    return null;
  }
}

/**
 * Send a message to a Feishu receiver
 * @param token - Tenant access token
 * @param receiverId - Receiver ID (open_id, user_id, etc.)
 * @param content - Message content
 * @param msgType - Message type (text, post, interactive, etc.)
 * @returns true if successful, false otherwise
 */
export async function sendMessage(
  token: string,
  receiverId: string,
  content: string,
  msgType: 'text' | 'post' | 'interactive' = 'text'
): Promise<boolean> {
  const config = getFeishuConfig();

  try {
    const response = await fetch(
      `${FEISHU_MESSAGE_URL}?receive_id_type=${encodeURIComponent(config.receiverType)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          receive_id: receiverId,
          msg_type: msgType,
          content: msgType === 'text'
            ? JSON.stringify({ text: content })
            : content,
        }),
      }
    );

    const data: FeishuMessageResponse = await response.json();

    if (data.code !== 0) {
      logger.error('feishu', 'Failed to send message', data.msg, {
        code: data.code,
        msg: data.msg,
        receiverId: receiverId.slice(0, 15) + '...',
      });
      return false;
    }

    logger.info('feishu', 'Message sent successfully', {
      receiverId: receiverId.slice(0, 15) + '...',
      messageId: data.data?.message_id,
    });

    return true;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error('feishu', 'Message request failed', errorMessage, {
      receiverId: receiverId.slice(0, 15) + '...',
    });
    return false;
  }
}

/**
 * Send a text message to all configured receivers
 * @param content - Message content
 * @returns Number of successful sends
 */
export async function sendToAllReceivers(content: string): Promise<number> {
  const config = getFeishuConfig();

  if (config.receiverIds.length === 0) {
    logger.warn('feishu', 'No Feishu receivers configured');
    return 0;
  }

  const token = await getTenantAccessToken();
  if (!token) {
    return 0;
  }

  let successCount = 0;

  for (const receiverId of config.receiverIds) {
    const sent = await sendMessage(token, receiverId, content, 'text');
    if (sent) {
      successCount++;
    }
  }

  logger.info('feishu', 'Messages sent to receivers', {
    total: config.receiverIds.length,
    success: successCount,
  });

  return successCount;
}

/**
 * Check if Feishu notification is properly configured
 */
export function isFeishuConfigured(): boolean {
  const config = getFeishuConfig();
  return !!config.appId && !!config.appSecret && config.receiverIds.length > 0;
}
