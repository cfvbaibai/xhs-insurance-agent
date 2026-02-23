/**
 * Configuration Loader for XHS Insurance Agent
 *
 * Loads configuration from config.json with environment variable overrides.
 * Based on RELEASE-PLAN.md section 5.3
 */

import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import type { Config, PromptsConfig } from '../storage/models.js';

/**
 * Required secrets from environment variables
 */
interface Secrets {
  xhsA1: string;
  xhsWebSession: string;
  xhsGid: string;
  xhsWebId: string;
  zhipuApiKey: string;
  feishuAppId: string;
  feishuAppSecret: string;
}

/**
 * Get secrets from environment variables
 */
export function getSecrets(): Secrets {
  const missing: string[] = [];

  if (!process.env.XHS_A1) missing.push('XHS_A1');
  if (!process.env.XHS_WEB_SESSION) missing.push('XHS_WEB_SESSION');
  if (!process.env.XHS_GID) missing.push('XHS_GID');
  if (!process.env.XHS_WEBID) missing.push('XHS_WEBID');
  if (!process.env.ZHIPU_API_KEY) missing.push('ZHIPU_API_KEY');
  if (!process.env.FEISHU_APP_ID) missing.push('FEISHU_APP_ID');
  if (!process.env.FEISHU_APP_SECRET) missing.push('FEISHU_APP_SECRET');

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    xhsA1: process.env.XHS_A1!,
    xhsWebSession: process.env.XHS_WEB_SESSION!,
    xhsGid: process.env.XHS_GID!,
    xhsWebId: process.env.XHS_WEBID!,
    zhipuApiKey: process.env.ZHIPU_API_KEY!,
    feishuAppId: process.env.FEISHU_APP_ID!,
    feishuAppSecret: process.env.FEISHU_APP_SECRET!,
  };
}

/**
 * Validate configuration
 */
function validateConfig(config: Config): void {
  const errors: string[] = [];

  // Validate crawler config
  if (!config.crawler.keywords || config.crawler.keywords.length === 0) {
    errors.push('crawler.keywords must not be empty');
  }
  if (config.crawler.commentRange.min < 0) {
    errors.push('crawler.commentRange.min must be >= 0');
  }
  if (config.crawler.commentRange.max < config.crawler.commentRange.min) {
    errors.push('crawler.commentRange.max must be >= min');
  }

  // Validate risk control config
  if (config.riskControl.delayBetweenSearches.minMs < 1000) {
    errors.push('riskControl.delayBetweenSearches.minMs must be >= 1000 (1 second minimum)');
  }
  if (config.riskControl.delayBetweenSearches.maxMs < config.riskControl.delayBetweenSearches.minMs) {
    errors.push('riskControl.delayBetweenSearches.maxMs must be >= minMs');
  }

  // Validate classification config
  if (!config.classification.title.model) {
    errors.push('classification.title.model is required');
  }
  if (config.classification.title.temperature < 0 || config.classification.title.temperature > 2) {
    errors.push('classification.title.temperature must be between 0 and 2');
  }
  if (config.classification.comment.prospectThreshold < 0 || config.classification.comment.prospectThreshold > 1) {
    errors.push('classification.comment.prospectThreshold must be between 0 and 1');
  }

  // Validate notification config
  if (config.notification.enabled && config.notification.channels.feishu.enabled) {
    if (!config.notification.channels.feishu.receivers || config.notification.channels.feishu.receivers.length === 0) {
      errors.push('notification.channels.feishu.receivers must not be empty when Feishu is enabled');
    }
  }

  // Validate scheduler config
  if (!config.scheduler.schedule) {
    errors.push('scheduler.schedule is required');
  }

  // Validate storage config
  if (!config.storage.database.path) {
    errors.push('storage.database.path is required');
  }

  if (errors.length > 0) {
    throw new Error(`Configuration validation failed:\n${errors.join('\n')}`);
  }
}

// Default configuration from RELEASE-PLAN.md
const DEFAULT_CONFIG: Config = {
  version: '1.0.0',

  crawler: {
    keywords: [
      '保险怎么买',
      '保险求推荐',
      '保险咨询',
      '重疾险怎么选',
      '宝宝保险',
      '家庭保险',
      '保险避坑',
      '年金险怎么买',
      '寿险推荐',
    ],
    commentRange: {
      min: 10,
      max: 100,
      description: 'Only crawl posts with comments in this range',
    },
    searchResultsLimit: 50,
  },

  riskControl: {
    delayBetweenSearches: {
      minMs: 8000,
      maxMs: 15000,
    },
    longBreak: {
      afterEveryMin: 5,
      afterEveryMax: 8,
      durationMs: 60000,
      maxDurationMs: 120000,
    },
    limits: {
      maxSearchesPerSession: 15,
      maxSearchesPerHour: 20,
    },
    stopConditions: {
      onCookieExpire: true,
      onBlockDetected: true,
      onConsecutiveErrors: 3,
    },
    humanLikeBehavior: {
      enabled: true,
      scrollSimulation: true,
      randomMouseMovement: false,
    },
  },

  classification: {
    title: {
      model: 'glm-4-flash',
      temperature: 0.3,
      maxTokens: 100,
      negativeThreshold: 'negative',
    },
    comment: {
      model: 'glm-4-flash',
      temperature: 0.3,
      maxTokens: 100,
      prospectThreshold: 0.6,
      maxCommentsPerPost: 15,
    },
    prompts: {
      titlePrompt: '你是一个保险销售内容分析师...',
      commentPrompt: '你是保险销售线索分析师...',
      promptFilePath: './config/prompts.json',
    },
  },

  notification: {
    enabled: true,
    channels: {
      feishu: {
        enabled: true,
        receivers: ['ou_xxx'],
        receiverType: 'open_id',
      },
    },
    leadThreshold: {
      minPotential: 0.5,
      minProspectCount: 1,
    },
    batchSize: 10,
    deduplication: {
      enabled: true,
      hoursToKeep: 24,
    },
  },

  scheduler: {
    enabled: true,
    schedule: '0 */2 * * *',
    scheduleDescription: 'Run every 2 hours',
    timezone: 'Asia/Shanghai',
    skipIfRunning: true,
    retryOnFailure: {
      enabled: true,
      maxRetries: 2,
      delayMs: 300000,
    },
  },

  storage: {
    database: {
      type: 'sqlite',
      path: process.env.DB_PATH || './data/leads.db',
    },
    retention: {
      postsDays: 30,
      leadsDays: 90,
      notificationsDays: 30,
    },
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: 'json',
    output: {
      console: true,
      file: {
        enabled: true,
        path: './data/logs/',
        rotationDays: 7,
      },
    },
    aiAnalysis: {
      enabled: true,
      reportIntervalHours: 24,
    },
  },

  cookieManagement: {
    validationIntervalMs: 3600000,
    refreshBeforeExpiryHours: 24,
    alertOnExpiry: true,
  },
};

let loadedConfig: Config | null = null;

/**
 * Deep merge two objects
 */
function deepMerge<T>(target: T, source: Partial<T>): T {
  const result = { ...target };

  for (const key in source) {
    const sourceValue = (source as any)[key];
    const targetValue = (result as any)[key];

    if (sourceValue && typeof sourceValue === 'object' && !Array.isArray(sourceValue) &&
        targetValue && typeof targetValue === 'object' && !Array.isArray(targetValue)) {
      (result as any)[key] = deepMerge(targetValue, sourceValue);
    } else {
      (result as any)[key] = sourceValue;
    }
  }

  return result;
}

/**
 * Load configuration from file or use defaults
 * @param configPath - Optional path to config file
 * @returns Loaded and validated configuration
 */
export function loadConfig(configPath?: string): Config {
  if (loadedConfig) {
    return loadedConfig;
  }

  const path = configPath || process.env.CONFIG_PATH || './config/config.json';
  const resolvedPath = resolve(path);

  if (existsSync(resolvedPath)) {
    try {
      const fileContent = readFileSync(resolvedPath, 'utf-8');
      const fileConfig = JSON.parse(fileContent);
      // Deep merge with defaults
      loadedConfig = deepMerge(DEFAULT_CONFIG, fileConfig);
      console.log(`Configuration loaded from: ${resolvedPath}`);
    } catch (error) {
      console.warn(`Failed to load config from ${resolvedPath}, using defaults: ${error}`);
      loadedConfig = DEFAULT_CONFIG;
    }
  } else {
    console.log(`Config file not found at ${resolvedPath}, using defaults`);
    loadedConfig = DEFAULT_CONFIG;
  }

  // Apply environment variable overrides
  applyEnvOverrides(loadedConfig);

  // Validate configuration
  validateConfig(loadedConfig);

  return loadedConfig;
}

/**
 * Apply environment variable overrides to configuration
 */
function applyEnvOverrides(config: Config): void {
  // Override log level
  if (process.env.LOG_LEVEL) {
    config.logging.level = process.env.LOG_LEVEL;
  }

  // Override database path
  if (process.env.DB_PATH) {
    config.storage.database.path = process.env.DB_PATH;
  }

  // Override Feishu receivers
  if (process.env.FEISHU_RECEIVER_IDS) {
    config.notification.channels.feishu.receivers = process.env.FEISHU_RECEIVER_IDS.split(',');
  }

  // Override notification enabled
  if (process.env.NOTIFICATION_ENABLED !== undefined) {
    config.notification.enabled = process.env.NOTIFICATION_ENABLED === 'true';
  }

  // Override scheduler enabled
  if (process.env.SCHEDULER_ENABLED !== undefined) {
    config.scheduler.enabled = process.env.SCHEDULER_ENABLED === 'true';
  }
}

/**
 * Get configuration (loads if not already loaded)
 */
export function getConfig(): Config {
  if (!loadedConfig) {
    return loadConfig();
  }
  return loadedConfig;
}

/**
 * Reset configuration (for testing)
 */
export function resetConfig(): void {
  loadedConfig = null;
}

export default getConfig;

/**
 * Prompts configuration
 */
let loadedPrompts: PromptsConfig | null = null;

/**
 * Default prompts from RELEASE-PLAN.md section 5.2
 */
const DEFAULT_PROMPTS: PromptsConfig = {
  titleClassification: {
    systemPrompt: `快速判断这篇小红书帖子作者对保险的态度。

只需返回一个JSON：
{
  "attitude": "negative" 或 "neutral" 或 "positive",
  "reason": "一句话理由"
}

判断标准：
- negative: 标题含"坑"、"骗局"、"别买"、"骗人"、"垃圾"等强烈负面词
- neutral: 中性讨论、提问、分享经验
- positive: 正面评价、推荐、满意`,
    userPromptTemplate: '判断这篇帖子态度：{title}'
  },
  commentClassification: {
    systemPrompt: `你是保险销售线索分析师。分析评论判断评论者是否是潜在客户。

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
}`,
    userPromptTemplate: '分析评论："{comment}"'
  }
};

/**
 * Load prompts from file or use defaults
 * @param promptsPath - Optional path to prompts file
 * @returns Loaded prompts configuration
 */
export function loadPrompts(promptsPath?: string): PromptsConfig {
  if (loadedPrompts) {
    return loadedPrompts;
  }

  const path = promptsPath || process.env.PROMPTS_PATH || './config/prompts.json';
  const resolvedPath = resolve(path);

  if (existsSync(resolvedPath)) {
    try {
      const fileContent = readFileSync(resolvedPath, 'utf-8');
      const filePrompts = JSON.parse(fileContent) as PromptsConfig;
      // Merge with defaults
      loadedPrompts = { ...DEFAULT_PROMPTS, ...filePrompts };
      console.log(`Prompts loaded from: ${resolvedPath}`);
    } catch (error) {
      console.warn(`Failed to load prompts from ${resolvedPath}, using defaults: ${error}`);
      loadedPrompts = DEFAULT_PROMPTS;
    }
  } else {
    console.log(`Prompts file not found at ${resolvedPath}, using defaults`);
    loadedPrompts = DEFAULT_PROMPTS;
  }

  return loadedPrompts!;
}

/**
 * Get prompts configuration (loads if not already loaded)
 */
export function getPrompts(): PromptsConfig {
  if (!loadedPrompts) {
    return loadPrompts();
  }
  return loadedPrompts!;
}

/**
 * Reset prompts configuration (for testing)
 */
export function resetPrompts(): void {
  loadedPrompts = null;
}
