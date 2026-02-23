/**
 * Core data models for XHS Insurance Agent
 * Defines all interfaces for posts, comments, leads, and notifications
 */

/**
 * Raw post data from XHS crawler (before database insertion)
 */
export interface RawPost {
  id: string;
  noteId: string;
  displayTitle: string;
  desc?: string;
  type: string;
  likedCount: number;
  commentCount: number;
  collectedCount: number;
  user?: {
    nickname: string;
    userId: string;
  };
  xsecToken: string;
  keyword?: string;
  discoveredAt?: string;
  postUrl?: string;
}

/**
 * Post stored in database
 */
export interface Post {
  id: string;                    // XHS note ID
  title: string;                 // Post title
  author_id: string;             // Author user ID
  author_name: string;           // Author nickname
  like_count: number;
  comment_count: number;
  collect_count: number;
  keyword: string;               // Search keyword that found it
  title_attitude: 'positive' | 'neutral' | 'negative';
  post_url: string;
  discovered_at: Date;
  processed_at: Date;
}

/**
 * Raw comment data from XHS
 */
export interface RawComment {
  id: string;
  content: string;
  authorName: string;
  authorId: string;
  likedCount: number;
  createdAt?: string;
}

/**
 * Comment stored in database
 */
export interface Comment {
  id: string;
  post_id: string;               // FK to Post
  content: string;
  author_name: string;
  author_id: string;
  purchase_potential: number;    // 0.0-1.0
  is_prospect: boolean;
  classified_at: Date;
}

/**
 * Lead - aggregated high-potential leads
 */
export interface Lead {
  id: string;
  post_id: string;               // FK to Post
  combined_potential: number;    // Max of comment potentials
  prospect_count: number;        // Number of prospect comments
  status: 'new' | 'notified' | 'viewed' | 'contacted';
  notified_at: Date | null;
  created_at: Date;
}

/**
 * Notification - tracks sent notifications
 */
export interface Notification {
  id: string;
  lead_id: string;
  receiver_id: string;
  sent_at: Date;
  status: 'sent' | 'delivered' | 'failed';
}

/**
 * Title classification result
 */
export interface TitleClassification {
  attitude: 'positive' | 'neutral' | 'negative';
  reason: string;
}

/**
 * Comment classification result
 */
export interface CommentClassification {
  purchase_potential: number;    // 0.0-1.0
  is_prospect: boolean;
  reason: string;
}

/**
 * Filter statistics from pre-filtering
 */
export interface FilterStats {
  total: number;
  excluded: number;
  reasons: {
    emptyTitle: number;
    agentAccount: number;
    zeroEngagement: number;
    tooShort: number;
    duplicate: number;
    outOfRange: number;          // Comment count out of range
  };
}

/**
 * Pre-filter result
 */
export interface FilterResult {
  posts: RawPost[];
  stats: FilterStats;
}

/**
 * Pipeline result
 */
export interface PipelineResult {
  leads: Lead[];
  stats: {
    postsProcessed: number;
    postsFiltered: number;
    titlesClassified: number;
    commentsFetched: number;
    commentsClassified: number;
    leadsCreated: number;
    durationMs: number;
  };
}

// ============================================================================
// Configuration Types (from RELEASE-PLAN.md section 5.4)
// ============================================================================

/**
 * Main configuration interface
 */
export interface Config {
  version: string;
  crawler: CrawlerConfig;
  riskControl: RiskControlConfig;
  classification: ClassificationConfig;
  notification: NotificationConfig;
  scheduler: SchedulerConfig;
  storage: StorageConfig;
  logging: LoggingConfig;
  cookieManagement: CookieManagementConfig;
}

export interface CrawlerConfig {
  keywords: string[];
  commentRange: {
    min: number;
    max: number;
    description: string;
  };
  searchResultsLimit: number;
}

export interface RiskControlConfig {
  delayBetweenSearches: {
    minMs: number;
    maxMs: number;
  };
  longBreak: {
    afterEveryMin: number;
    afterEveryMax: number;
    durationMs: number;
    maxDurationMs: number;
  };
  limits: {
    maxSearchesPerSession: number;
    maxSearchesPerHour: number;
  };
  stopConditions: {
    onCookieExpire: boolean;
    onBlockDetected: boolean;
    onConsecutiveErrors: number;
  };
  humanLikeBehavior: {
    enabled: boolean;
    scrollSimulation: boolean;
    randomMouseMovement: boolean;
  };
}

export interface ClassificationConfig {
  title: {
    model: string;
    temperature: number;
    maxTokens: number;
    negativeThreshold: string;
  };
  comment: {
    model: string;
    temperature: number;
    maxTokens: number;
    prospectThreshold: number;
    maxCommentsPerPost: number;
  };
  prompts: {
    titlePrompt: string;
    commentPrompt: string;
    promptFilePath: string;
  };
}

export interface NotificationConfig {
  enabled: boolean;
  channels: {
    feishu: {
      enabled: boolean;
      receivers: string[];
      receiverType: string;
    };
  };
  leadThreshold: {
    minPotential: number;
    minProspectCount: number;
  };
  batchSize: number;
  deduplication: {
    enabled: boolean;
    hoursToKeep: number;
  };
}

export interface SchedulerConfig {
  enabled: boolean;
  schedule: string;
  scheduleDescription: string;
  timezone: string;
  skipIfRunning: boolean;
  retryOnFailure: {
    enabled: boolean;
    maxRetries: number;
    delayMs: number;
  };
}

export interface StorageConfig {
  database: {
    type: string;
    path: string;
  };
  retention: {
    postsDays: number;
    leadsDays: number;
    notificationsDays: number;
  };
}

export interface LoggingConfig {
  level: string;
  format: string;
  output: {
    console: boolean;
    file: {
      enabled: boolean;
      path: string;
      rotationDays: number;
    };
  };
  aiAnalysis: {
    enabled: boolean;
    reportIntervalHours: number;
  };
}

export interface CookieManagementConfig {
  validationIntervalMs: number;
  refreshBeforeExpiryHours: number;
  alertOnExpiry: boolean;
}

/**
 * Prompts configuration
 */
export interface PromptsConfig {
  titleClassification: {
    systemPrompt: string;
    userPromptTemplate: string;
  };
  commentClassification: {
    systemPrompt: string;
    userPromptTemplate: string;
  };
}

/**
 * System state stored in database
 */
export interface SystemState {
  key: string;
  value: string;
  updated_at: Date;
}

/**
 * Known system state keys
 */
export enum SystemStateKeys {
  LAST_CRAWL_TIME = 'last_crawl_time',
  LAST_NOTIFICATION_TIME = 'last_notification_time',
  HOURLY_SEARCH_COUNT = 'hourly_search_count',
  HOURLY_SEARCH_COUNT_TIMESTAMP = 'hourly_search_count_timestamp',
  SESSION_SEARCH_COUNT = 'session_search_count',
  CONSECUTIVE_ERRORS = 'consecutive_errors',
}
