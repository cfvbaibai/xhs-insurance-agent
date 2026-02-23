# XHS Insurance Agent - First Release Plan

## Executive Summary

Based on POC learnings, this document outlines the architecture, features, and design for the first production release of the XHS Insurance Agent - an automated lead discovery system for insurance agents.

---

## 1. Product Overview

### 1.1 Problem Statement
Insurance agents spend significant time manually searching social media for potential customers. Current process is:
- Time-consuming (hours of daily browsing)
- Inconsistent (miss good leads)
- Not scalable (limited by agent's time)

### 1.2 Solution
Automated system that:
- Monitors Xiaohongshu (小红书) for insurance-related discussions
- Identifies high-potential customers using AI
- Sends real-time notifications to agents
- Provides actionable lead information

### 1.3 Target Users
- AIA insurance sales agents
- Primarily in China mainland
- Need efficient lead discovery

---

## 2. Core Features (MVP)

### 2.1 Lead Discovery Engine

| Feature | Description | Priority |
|---------|-------------|----------|
| Keyword Search | Search XHS with purchase-intent keywords | P0 |
| Engagement Filter | Only posts with 10-100 comments | P0 |
| Title Classification | Filter out negative/anti-insurance posts | P0 |
| Comment Analysis | Find real prospects in comments | P0 |
| Prospect Scoring | Score comments by purchase potential | P0 |

### 2.2 Notification System

| Feature | Description | Priority |
|---------|-------------|----------|
| Feishu Push | Real-time push to Feishu app | P0 |
| Rich Cards | Include post context + prospect comments | P0 |
| Deep Links | Direct link to post for quick reply | P0 |
| Batch Mode | Daily digest option | P1 |

### 2.3 Lead Management

| Feature | Description | Priority |
|---------|-------------|----------|
| Lead Storage | SQLite database for all leads | P0 |
| Deduplication | Avoid duplicate notifications | P0 |
| Lead History | Track discovered leads over time | P1 |
| Export | CSV export for CRM integration | P2 |

### 2.4 Scheduling & Automation

| Feature | Description | Priority |
|---------|-------------|----------|
| Scheduled Crawling | Run at configurable intervals (e.g., every 2-4 hours) | P0 |
| Rate Limiting | Safe crawling to avoid detection | P0 |
| Cookie Expiry Detection | Auto-stop when cookies expire | P0 |
| Error Recovery | Resume from failures | P1 |
| Health Monitoring | Alert on system issues | P1 |

### 2.5 Risk Control (Critical)

| Feature | Description | Priority |
|---------|-------------|----------|
| Rate Limiter | Min 8-15s delay, max 20 searches/hour | P0 |
| Session Limits | Max 15 searches per session | P0 |
| Long Breaks | 60-120s break every 5-8 searches | P0 |
| Cookie Validation | Check login status before each run | P0 |
| Auto-Stop on Expire | Stop immediately if cookies invalid | P0 |
| Human-like Behavior | Random delays, scrolling simulation | P1 |
| Alert on Block | Notify if XHS blocks the account | P1 |

---

## 3. Architecture Design

### 3.1 System Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        XHS Insurance Agent                       │
├──────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐        │
│  │   Scheduler  │───▶│    Crawler   │───▶│   Pipeline   │        │
│  │   (Cron)     │    │  (Playwright)│    │              │        │
│  └──────────────┘    └──────────────┘    └──────┬───────┘        │
│                                                 │                │
│                              ┌──────────────────┼───────────┐    │
│                              ▼                  ▼           ▼    │
│                      ┌──────────────┐  ┌──────────────┐ ┌──────┐ │
│                      │ Pre-Filter   │  │   Title      │ │ Data │ │
│                      │ (Engagement) │  │ Classifier   │ │Store │ │
│                      └──────┬───────┘  └──────┬───────┘ └──┬───┘ │
│                             │                 │            │     │
│                             │    Negative?    │            │     │
│                             │      ▼          ▼            │     │
│                             │   ┌────────────────┐         │     │
│                             │   │  SKIP          │         │     │
│                             │   └────────────────┘         │     │
│                             │                              │     │
│                             │  Neutral/Positive?           │     │
│                             │      ▼                       │     │
│                             │  ┌──────────────┐            │     │
│                             └─▶│   Comment    │────────────┤     │
│                                │   Fetcher    │            │     │
│                                └──────┬───────┘            │     │
│                                       │                    │     │
│                                       ▼                    │     │
│                                ┌──────────────┐            │     │
│                                │   Comment    │            │     │
│                                │ Classifier   │            │     │
│                                └──────┬───────┘            │     │
│                                       │                    │     │
│                                       ▼                    │     │
│                                ┌──────────────┐            │     │
│                                │   Lead       │────────────┘     │
│                                │   Aggregator │                  │
│                                └──────┬───────┘                  │
│                                       │                          │
└───────────────────────────────────────┼──────────────────────────┘
                                        │
                                        ▼
                              ┌──────────────────┐
                              │   Notifier       │
                              │   (Feishu API)   │
                              └──────────────────┘
```

### 3.2 Technology Stack

| Layer | Technology | Rationale |
|-------|------------|-----------|
| Language | TypeScript | Type safety, good ecosystem |
| Runtime | Node.js 20+ | Async I/O, Playwright support |
| Browser Automation | Playwright | Reliable, good anti-detection |
| LLM | Z.AI GLM-4-Flash | Chinese language optimization |
| Database | SQLite | Simple, embedded, sufficient for MVP |
| Scheduler | node-cron | Simple, reliable |
| Notifications | Feishu App API | Official API, rich cards |
| Config | dotenv + JSON | Simple configuration |

### 3.3 Directory Structure

```
xhs-insurance-agent/
├── src/
│   ├── crawler/
│   │   ├── xhs-client.ts       # XHS browser automation
│   │   ├── search.ts           # Search logic
│   │   └── rate-limiter.ts     # Rate limiting
│   │
│   ├── pipeline/
│   │   ├── prefilter.ts        # Engagement filtering
│   │   ├── title-classifier.ts # Title classification
│   │   ├── comment-fetcher.ts  # Comment extraction
│   │   └── comment-classifier.ts # Comment analysis
│   │
│   ├── storage/
│   │   ├── database.ts         # SQLite operations
│   │   ├── models.ts           # Data models
│   │   └── migrations/         # DB migrations
│   │
│   ├── notifier/
│   │   ├── feishu.ts           # Feishu integration
│   │   └── templates.ts        # Message templates
│   │
│   ├── scheduler/
│   │   └── jobs.ts             # Cron jobs
│   │
│   └── index.ts                # Entry point
│
├── config/
│   ├── keywords.json           # Search keywords
│   └── settings.json           # App settings
│
├── data/
│   ├── cookies.json            # XHS session
│   ├── leads.db               # SQLite database
│   └── logs/                  # Application logs
│
├── tests/
│   ├── unit/
│   └── integration/
│
├── package.json
├── tsconfig.json
└── README.md
```

---

## 4. Data Models

### 4.1 Core Entities

```typescript
// Post - stores discovered posts
interface Post {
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

// Comment - stores analyzed comments
interface Comment {
  id: string;
  post_id: string;               // FK to Post
  content: string;
  author_name: string;
  purchase_potential: number;    // 0.0-1.0
  is_prospect: boolean;
  classified_at: Date;
}

// Lead - aggregated high-potential leads
interface Lead {
  id: string;
  post_id: string;               // FK to Post
  combined_potential: number;    // Max of comment potentials
  prospect_count: number;        // Number of prospect comments
  status: 'new' | 'notified' | 'viewed' | 'contacted';
  notified_at: Date;
  created_at: Date;
}

// Notification - tracks sent notifications
interface Notification {
  id: string;
  lead_id: string;
  receiver_id: string;
  sent_at: Date;
  status: 'sent' | 'delivered' | 'failed';
}
```

### 4.2 Database Schema

```sql
-- Posts table
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author_id TEXT,
  author_name TEXT,
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  collect_count INTEGER DEFAULT 0,
  keyword TEXT,
  title_attitude TEXT CHECK(title_attitude IN ('positive', 'neutral', 'negative')),
  post_url TEXT,
  discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  processed_at DATETIME
);

CREATE INDEX idx_posts_discovered ON posts(discovered_at);
CREATE INDEX idx_posts_keyword ON posts(keyword);

-- Comments table
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  content TEXT,
  author_name TEXT,
  purchase_potential REAL DEFAULT 0,
  is_prospect BOOLEAN DEFAULT 0,
  classified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id)
);

CREATE INDEX idx_comments_post ON comments(post_id);
CREATE INDEX idx_comments_prospect ON comments(is_prospect);

-- Leads table
CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  combined_potential REAL DEFAULT 0,
  prospect_count INTEGER DEFAULT 0,
  status TEXT DEFAULT 'new' CHECK(status IN ('new', 'notified', 'viewed', 'contacted')),
  notified_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id)
);

CREATE INDEX idx_leads_status ON leads(status);
CREATE INDEX idx_leads_potential ON leads(combined_potential DESC);

-- Notifications table
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  receiver_id TEXT NOT NULL,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  status TEXT DEFAULT 'sent',
  FOREIGN KEY (lead_id) REFERENCES leads(id)
);

-- System state table
CREATE TABLE system_state (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 5. API Design

### 5.1 Configuration File (config.json)

```json
{
  "version": "1.0.0",

  "crawler": {
    "keywords": [
      "保险怎么买",
      "保险求推荐",
      "保险咨询",
      "重疾险怎么选",
      "宝宝保险",
      "家庭保险",
      "保险避坑",
      "年金险怎么买",
      "寿险推荐"
    ],
    "commentRange": {
      "min": 10,
      "max": 100,
      "description": "Only crawl posts with comments in this range"
    },
    "searchResultsLimit": 50,
    "description": "Max search results to process per keyword"
  },

  "riskControl": {
    "delayBetweenSearches": {
      "minMs": 8000,
      "maxMs": 15000
    },
    "longBreak": {
      "afterEveryMin": 5,
      "afterEveryMax": 8,
      "durationMs": 60000,
      "maxDurationMs": 120000
    },
    "limits": {
      "maxSearchesPerSession": 15,
      "maxSearchesPerHour": 20
    },
    "stopConditions": {
      "onCookieExpire": true,
      "onBlockDetected": true,
      "onConsecutiveErrors": 3
    },
    "humanLikeBehavior": {
      "enabled": true,
      "scrollSimulation": true,
      "randomMouseMovement": false
    }
  },

  "classification": {
    "title": {
      "model": "glm-4-flash",
      "temperature": 0.3,
      "maxTokens": 100,
      "negativeThreshold": "negative",
      "description": "Filter out posts with negative attitude"
    },
    "comment": {
      "model": "glm-4-flash",
      "temperature": 0.3,
      "maxTokens": 100,
      "prospectThreshold": 0.6,
      "maxCommentsPerPost": 15,
      "description": "Analyze comments for purchase intent"
    },
    "prompts": {
      "titlePrompt": "你是一个保险销售内容分析师...",
      "commentPrompt": "你是保险销售线索分析师...",
      "promptFilePath": "./config/prompts.json"
    }
  },

  "notification": {
    "enabled": true,
    "channels": {
      "feishu": {
        "enabled": true,
        "receivers": ["ou_xxx", "ou_yyy"],
        "receiverType": "open_id"
      }
    },
    "leadThreshold": {
      "minPotential": 0.5,
      "minProspectCount": 1
    },
    "batchSize": 10,
    "deduplication": {
      "enabled": true,
      "hoursToKeep": 24
    }
  },

  "scheduler": {
    "enabled": true,
    "schedule": "0 */2 * * *",
    "scheduleDescription": "Run every 2 hours",
    "timezone": "Asia/Shanghai",
    "skipIfRunning": true,
    "retryOnFailure": {
      "enabled": true,
      "maxRetries": 2,
      "delayMs": 300000
    }
  },

  "storage": {
    "database": {
      "type": "sqlite",
      "path": "./data/leads.db"
    },
    "retention": {
      "postsDays": 30,
      "leadsDays": 90,
      "notificationsDays": 30
    }
  },

  "logging": {
    "level": "info",
    "format": "json",
    "output": {
      "console": true,
      "file": {
        "enabled": true,
        "path": "./data/logs/",
        "rotationDays": 7
      }
    },
    "aiAnalysis": {
      "enabled": true,
      "reportIntervalHours": 24
    }
  },

  "cookieManagement": {
    "validationIntervalMs": 3600000,
    "refreshBeforeExpiryHours": 24,
    "alertOnExpiry": true
  }
}
```

### 5.2 Prompt Configuration (config/prompts.json)

```json
{
  "titleClassification": {
    "systemPrompt": "快速判断这篇小红书帖子作者对保险的态度。\n\n只需返回一个JSON：\n{\n  \"attitude\": \"negative\" 或 \"neutral\" 或 \"positive\",\n  \"reason\": \"一句话理由\"\n}\n\n判断标准：\n- negative: 标题含\"坑\"、\"骗局\"、\"别买\"、\"骗人\"、\"垃圾\"等强烈负面词\n- neutral: 中性讨论、提问、分享经验\n- positive: 正面评价、推荐、满意",
    "userPromptTemplate": "判断这篇帖子态度：{title}"
  },

  "commentClassification": {
    "systemPrompt": "你是保险销售线索分析师。分析评论判断评论者是否是潜在客户。\n\n高潜力评论 (potential = 0.7-1.0)：\n- 明确询问购买：\"怎么买?\", \"哪里买?\", \"求链接\", \"私信我\"\n- 询问价格：\"多少钱?\", \"保费多少?\"\n- 求推荐：\"求推荐\", \"有靠谱的吗\", \"哪个好\"\n- 表达购买意向：\"想买\", \"准备买\", \"正在考虑\"\n- 询问细节：\"保什么?\", \"怎么理赔?\"\n\n低潜力评论 (potential = 0.1-0.3)：\n- 纯表情、无意义\n- 已买过的分享\n- 代理人广告\n- 纯吐槽\n\n返回JSON：\n{\n  \"purchase_potential\": 0.0-1.0,\n  \"is_prospect\": true/false,\n  \"reason\": \"简短理由\"\n}",
    "userPromptTemplate": "分析评论：\"{comment}\""
  }
}
```

### 5.3 Environment Variables

```bash
# Required Secrets (not in config.json)
XHS_A1=xxx                    # XHS cookie
XHS_WEB_SESSION=xxx           # XHS cookie
XHS_GID=xxx                   # XHS cookie
XHS_WEBID=xxx                 # XHS cookie
ZHIPU_API_KEY=xxx             # Z.AI API key
FEISHU_APP_ID=xxx             # Feishu app ID
FEISHU_APP_SECRET=xxx         # Feishu app secret

# Optional Overrides
CONFIG_PATH=./config/config.json   # Custom config path
LOG_LEVEL=debug                    # Override log level
NODE_ENV=production
```

### 5.4 Configuration Validation

```typescript
interface Config {
  version: string;
  crawler: {
    keywords: string[];
    commentRange: { min: number; max: number };
    searchResultsLimit: number;
  };
  riskControl: {
    delayBetweenSearches: { minMs: number; maxMs: number };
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
  };
  classification: {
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
  };
  notification: {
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
  };
  scheduler: {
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
  };
  storage: {
    database: {
      type: string;
      path: string;
    };
    retention: {
      postsDays: number;
      leadsDays: number;
      notificationsDays: number;
    };
  };
  logging: {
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
  };
  cookieManagement: {
    validationIntervalMs: number;
    refreshBeforeExpiryHours: number;
    alertOnExpiry: boolean;
  };
}
```

### 5.2 Core Functions

```typescript
// Main pipeline
async function runLeadDiscovery(): Promise<void>

// Crawler
async function searchPosts(keyword: string): Promise<RawPost[]>
async function fetchComments(postId: string): Promise<RawComment[]>

// Classification
function classifyTitle(title: string): Promise<TitleClassification>
function classifyComment(content: string): Promise<CommentClassification>

// Storage
function savePost(post: Post): void
function saveComment(comment: Comment): void
function saveLead(lead: Lead): void
function getRecentLeads(limit: number): Lead[]
function markLeadNotified(leadId: string): void

// Notification
function sendFeishuNotification(lead: Lead): Promise<void>
function buildLeadMessage(lead: Lead): string
```

---

## 6. Notification Format

### 6.1 Feishu Card Template

```
【保险线索通知】🔴 高潜力客户发现

━━━━━━━━━━━━━━━━━━━━━━

📌 帖子：[标题]
👤 作者：[作者名]
📊 互动：👍 [X] 💬 [Y] ⭐ [Z]
🔗 [查看原帖]

━━━━━━━━━━━━━━━━━━━━━━

💬 发现 [N] 位潜在客户：

1️⃣ @[评论者A]
   "怎么买？求推荐"
   购买意向：⭐⭐⭐⭐ (0.8)

2️⃣ @[评论者B]
   "想给家人买保险"
   购买意向：⭐⭐⭐⭐⭐ (0.9)

━━━━━━━━━━━━━━━━━━━━━━

⏰ 发现时间：2026-02-22 12:00
🤖 XHS Insurance Agent
```

---

## 7. Deployment

### 7.1 Requirements

- Node.js 20+
- 2GB RAM minimum
- 10GB disk space
- Stable internet connection
- XHS account with valid cookies

### 7.2 Environment Variables

```bash
# XHS Authentication
XHS_A1=xxx
XHS_WEB_SESSION=xxx
XHS_GID=xxx
XHS_WEBID=xxx

# Z.AI API
ZHIPU_API_KEY=xxx

# Feishu App
FEISHU_APP_ID=xxx
FEISHU_APP_SECRET=xxx
FEISHU_RECEIVER_IDS=ou_xxx,ou_yyy

# Optional
LOG_LEVEL=info
NODE_ENV=production
```

### 7.3 Running

```bash
# Install
pnpm install

# Run once (manual)
pnpm start

# Run with scheduler (periodic auto-run)
pnpm start:scheduled

# Docker
docker build -t xhs-insurance-agent .
docker run -d --env-file .env xhs-insurance-agent
```

### 7.4 Periodic Auto-Run Behavior

```
┌─────────────────────────────────────────────────────────────────┐
│                    Scheduled Job (Every 2-4 hours)              │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  1. Cookie Validation                                           │
│     ├── Valid → Continue                                        │
│     └── Expired → STOP & Alert                                  │
│                                                                 │
│  2. Rate Limit Check                                            │
│     ├── Under hourly limit → Continue                           │
│     └── Over limit → Skip this run, wait for next               │
│                                                                 │
│  3. Search & Crawl (with risk control)                          │
│     ├── 8-15s random delay between searches                     │
│     ├── 60-120s break every 5-8 searches                        │
│     ├── Max 15 searches per session                             │
│     └── Stop if any block detected                              │
│                                                                 │
│  4. Classification & Notification                               │
│     ├── Only process neutral/positive posts                     │
│     ├── Analyze comments                                        │
│     └── Send leads to Feishu                                    │
│                                                                 │
│  5. Cleanup & Sleep                                             │
│     ├── Save state                                              │
│     ├── Clear session counters                                  │
│     └── Wait for next scheduled run                             │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 7.5 Risk Control Parameters

```json
{
  "riskControl": {
    "minDelayMs": 8000,
    "maxDelayMs": 15000,
    "longBreakIntervalMin": 5,
    "longBreakIntervalMax": 8,
    "longBreakMs": 60000,
    "maxSearchesPerSession": 15,
    "maxSearchesPerHour": 20,
    "stopOnCookieExpire": true,
    "stopOnBlock": true,
    "humanLikeScrolling": true
  }
}
```

---

## 8. Monitoring & Logging

### 8.0 AI-Oriented Logging System

The logging system is designed for AI analysis to automatically detect issues and improvement opportunities.

#### Log Structure (AI-Optimized)

```typescript
interface AILogEntry {
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  component: 'crawler' | 'classifier' | 'notifier' | 'scheduler' | 'system';
  action: string;           // What action was performed
  result: 'success' | 'failure' | 'partial';
  duration_ms?: number;     // How long it took
  input?: object;           // What was input
  output?: object;          // What was output
  error?: string;           // Error message if failed
  metadata?: object;        // Additional context
  trace_id: string;         // For correlating related logs
}
```

#### Example Logs

```json
// Successful crawl
{
  "timestamp": "2026-02-22T12:00:05Z",
  "level": "info",
  "component": "crawler",
  "action": "search_posts",
  "result": "success",
  "duration_ms": 2340,
  "input": {"keyword": "保险怎么买"},
  "output": {"posts_found": 44, "posts_in_range": 10},
  "trace_id": "abc123"
}

// Classification failure
{
  "timestamp": "2026-02-22T12:00:10Z",
  "level": "warn",
  "component": "classifier",
  "action": "classify_comment",
  "result": "failure",
  "duration_ms": 1500,
  "input": {"comment_length": 5},
  "error": "API timeout after 1500ms",
  "trace_id": "abc123"
}

// Cookie expired
{
  "timestamp": "2026-02-22T12:00:00Z",
  "level": "error",
  "component": "system",
  "action": "validate_cookies",
  "result": "failure",
  "metadata": {"last_valid": "2026-02-21T10:00:00Z"},
  "error": "Login indicator not found",
  "trace_id": "def456"
}
```

#### AI Analysis Capabilities

The structured logs enable AI to:

1. **Detect Anomalies**
   - Sudden increase in failures
   - Unusual API latency
   - Rate limit approaching

2. **Identify Patterns**
   - Which keywords yield most leads
   - Best times to crawl
   - Common failure causes

3. **Suggest Improvements**
   - Optimize keywords based on lead yield
   - Adjust rate limits based on block frequency
   - Tune classification thresholds

4. **Generate Reports**
   - Daily/weekly performance summaries
   - Root cause analysis for failures
   - Recommendations for improvement

### 8.1 Metrics to Track

| Metric | Description |
|--------|-------------|
| posts_searched | Posts found by crawler |
| posts_filtered | Posts filtered out |
| posts_analyzed | Posts fully processed |
| leads_found | New leads discovered |
| notifications_sent | Feishu notifications sent |
| api_errors | LLM API errors |
| crawl_errors | Crawler errors |
| runtime_ms | Pipeline execution time |

### 8.2 Log Format

```
[2026-02-22 12:00:00] INFO  [crawler] Searching keyword: 保险怎么买
[2026-02-22 12:00:05] INFO  [crawler] Found 44 posts, 10 in range
[2026-02-22 12:00:10] INFO  [pipeline] Processing post: xxx (15 comments)
[2026-02-22 12:00:12] INFO  [classifier] Title attitude: neutral
[2026-02-22 12:00:15] INFO  [classifier] Found 3 prospects in comments
[2026-02-22 12:00:16] INFO  [notifier] Sent lead to Feishu: ou_xxx
```

---

## 9. Security Considerations

### 9.1 Cookie Management
- Store cookies securely (not in git)
- Refresh cookies before expiry
- Handle session invalidation gracefully

### 9.2 Rate Limiting
- Respect XHS rate limits
- Random delays between requests
- Session limits to avoid detection

### 9.3 Data Privacy
- Don't store sensitive user data
- Only store necessary lead info
- Implement data retention policy

### 9.4 Auto-Stop on Cookie Expiry

```typescript
// Cookie validation before each run
async function validateCookies(): Promise<boolean> {
  try {
    // Visit XHS and check login status
    await page.goto('https://www.xiaohongshongshu.com/explore');
    const isLoggedIn = await checkLoginIndicator();

    if (!isLoggedIn) {
      // Stop immediately and alert
      logger.error('Cookie expired! Stopping all operations.');
      await sendAlert('Cookie expired, manual intervention required');
      return false;
    }
    return true;
  } catch (error) {
    logger.error('Cookie validation failed', error);
    return false;
  }
}

// Main scheduled job
async function scheduledRun() {
  // Step 1: Validate cookies first
  if (!await validateCookies()) {
    return; // Stop immediately
  }

  // Step 2: Check rate limits
  if (isOverHourlyLimit()) {
    logger.info('Over hourly limit, skipping this run');
    return;
  }

  // Step 3: Run pipeline with risk control
  await runPipelineWithRiskControl();
}
```

---

### 10.1 Phase 2 Features
- Web dashboard for lead management
- Multiple notification channels (WeChat, Email)
- Lead scoring with user feedback
- Auto-reply suggestion generation

### 10.2 Phase 3 Features
- CRM integration (Salesforce, HubSpot)
- Multi-platform support (Douyin, Weibo)
- Team collaboration features
- Analytics and reporting

---

## 11. Success Metrics

### 11.1 KPIs

| Metric | Target |
|--------|--------|
| Leads discovered per day | 50+ |
| True positive rate | > 70% |
| Notification latency | < 5 minutes |
| System uptime | > 99% |
| API cost per lead | < ¥0.10 |

### 11.2 Validation
- Track agent feedback on lead quality
- Monitor conversion rate from leads
- Measure time saved vs manual search

---

## 12. Timeline

| Phase | Duration | Deliverables |
|-------|----------|--------------|
| Week 1 | 5 days | Core architecture, crawler refactor |
| Week 2 | 5 days | Classification pipeline, database |
| Week 3 | 5 days | Notifications, scheduler, testing |
| Week 4 | 5 days | Polish, documentation, deployment |

---

## 13. Appendix

### A. POC Learnings Applied

| Learning | Applied In |
|----------|-----------|
| Comment prospects > post prospects | Comment-focused pipeline |
| 10-100 comments sweet spot | Pre-filter configuration |
| Negative posts waste API calls | Title classification filter |
| Direct URLs don't work | Navigate via search results |
| /search_result/ vs /explore/ | Correct URL handling |

### B. Risk Mitigation

| Risk | Mitigation |
|------|------------|
| XHS blocks crawler | Rate limiting, human-like behavior |
| LLM API costs | Caching, efficient prompts |
| Cookie expiration | Auto-refresh, alerts |
| False positives | Threshold tuning, agent feedback |
