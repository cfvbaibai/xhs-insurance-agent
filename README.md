# XHS Insurance Agent

AI-powered lead discovery system for insurance agents on Xiaohongshu (小红书).

## Overview

This system automatically discovers potential insurance customers by:
1. **Searching** XHS for insurance-related posts with high engagement
2. **Filtering** posts by comment count (10-100 comments sweet spot)
3. **Classifying** post attitudes (skip negative posts early)
4. **Analyzing** comments to find real prospects with purchase intent
5. **Notifying** you via Feishu when high-potential leads are found

## Quick Start

### 1. Install Dependencies

```bash
pnpm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

Required environment variables:

| Variable | Description | How to Get |
|----------|-------------|------------|
| `XHS_A1` | XHS cookie | Browser DevTools → Application → Cookies |
| `XHS_WEB_SESSION` | XHS cookie | Browser DevTools → Application → Cookies |
| `XHS_GID` | XHS cookie | Browser DevTools → Application → Cookies |
| `XHS_WEBID` | XHS cookie | Browser DevTools → Application → Cookies |
| `ZHIPU_API_KEY` | Z.AI API key | https://open.bigmodel.cn/ |
| `FEISHU_APP_ID` | Feishu app ID | Feishu Open Platform |
| `FEISHU_APP_SECRET` | Feishu app secret | Feishu Open Platform |
| `FEISHU_RECEIVER_IDS` | Feishu user IDs | Comma-separated open_ids |

### 3. Run

```bash
# Single run (execute once and exit)
pnpm start

# Scheduled mode (run every 2 hours)
pnpm start:scheduled
```

## How It Works

### Pipeline Flow

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   Search    │────▶│  Pre-filter │────▶│   Classify  │
│   (XHS)     │     │ (10-100 cmnts)│   │   (Title)   │
└─────────────┘     └─────────────┘     └──────┬──────┘
                                               │
                         ┌─────────────────────┼─────────────────────┐
                         │                     │                     │
                         ▼                     ▼                     ▼
                    ┌──────────┐         ┌──────────┐         ┌──────────┐
                    │ NEGATIVE │         │ NEUTRAL  │         │ POSITIVE │
                    │  (SKIP)  │         │          │         │          │
                    └──────────┘         └────┬─────┘         └────┬─────┘
                                              │                    │
                                              ▼                    ▼
                                       ┌──────────────────────────────┐
                                       │     Fetch & Analyze Comments │
                                       │    (Find purchase intent)    │
                                       └──────────────┬───────────────┘
                                                      │
                                                      ▼
                                              ┌──────────────┐
                                              │   Aggregate  │
                                              │    Leads     │
                                              └──────┬───────┘
                                                     │
                                                     ▼
                                              ┌──────────────┐
                                              │   Notify via │
                                              │   Feishu     │
                                              └──────────────┘
```

### Rate Limiting (Anti-Detection)

The system includes built-in rate limiting to avoid being blocked by XHS:

- **8-15 seconds** delay between searches (random)
- **60-120 seconds** break every 5-8 searches
- **Maximum 15 searches** per session
- **Maximum 20 searches** per hour
- **Human-like scrolling** simulation

### Comment Classification

Comments are analyzed for purchase intent using these signals:

**High Potential (0.7-1.0):**
- 明确询问购买："怎么买?", "哪里买?", "求链接"
- 询问价格："多少钱?", "保费多少?"
- 求推荐："求推荐", "有靠谱的吗"
- 表达购买意向："想买", "准备买", "正在考虑"

**Low Potential (0.1-0.3):**
- 纯表情、无意义评论
- 已买过的分享
- 代理人广告
- 纯吐槽

## Configuration

### config/config.json

Main configuration file with all settings:

```json
{
  "crawler": {
    "keywords": ["保险怎么买", "保险求推荐", ...],
    "commentRange": { "min": 10, "max": 100 },
    "searchResultsLimit": 50
  },
  "riskControl": {
    "delayBetweenSearches": { "minMs": 8000, "maxMs": 15000 },
    "longBreak": { "afterEveryMin": 5, "afterEveryMax": 8, "durationMs": 60000 },
    "limits": { "maxSearchesPerSession": 15, "maxSearchesPerHour": 20 }
  },
  "notification": {
    "enabled": true,
    "leadThreshold": { "minPotential": 0.5, "minProspectCount": 1 }
  },
  "scheduler": {
    "enabled": true,
    "schedule": "0 */2 * * *",
    "timezone": "Asia/Shanghai"
  }
}
```

### config/prompts.json

LLM classification prompts (customize as needed).

## Notification Format

When leads are found, you'll receive a Feishu message like:

```
【保险线索通知】🔴 高潜力客户发现

━━━━━━━━━━━━━━━━━━━━━━

📌 帖子：保险怎么买才不会踩坑？
👤 作者：小明同学
📊 互动：👍 234 💬 56 ⭐ 89
🔗 https://www.xiaohongshu.com/explore/xxx

━━━━━━━━━━━━━━━━━━━━━━

💬 发现 3 位潜在客户：

1️⃣ @用户A
   "怎么买？求推荐"
   购买意向：⭐⭐⭐⭐ (0.80)

2️⃣ @用户B
   "想给宝宝买保险"
   购买意向：⭐⭐⭐⭐⭐ (0.90)

━━━━━━━━━━━━━━━━━━━━━━

⏰ 发现时间：2026-02-22 12:00
🤖 XHS Insurance Agent
```

## Data Storage

All data is stored in SQLite (`data/leads.db`):

| Table | Description |
|-------|-------------|
| `posts` | Discovered posts with classification |
| `comments` | Analyzed comments with purchase potential |
| `leads` | Aggregated high-potential leads |
| `notifications` | Sent notification records |
| `system_state` | Rate limit counters, last run time |

## Command Line Options

```bash
tsx src/index.ts [options]

Options:
  --once             Run pipeline once and exit (default)
  --scheduled        Run continuously with cron scheduling
  --config <path>    Path to custom config file
  --log-level <lvl>  Override log level (debug, info, warn, error)
  --help, -h         Show help message
```

## Running in Background

### Option 1: Using nohup (Simple)

```bash
# Start
pnpm start:background

# Stop
pnpm stop

# View logs
tail -f data/logs/nohup-out.log
```

### Option 2: Using PM2 (Recommended)

```bash
# Install PM2 globally
pnpm global add pm2

# Start
pnpm pm2:start

# View logs
pnpm pm2:logs

# Monitor
pnpm pm2:monit

# Stop
pnpm pm2:stop

# Auto-start on boot
pm2 startup
pm2 save
```

### Option 3: Using systemd (Production)

```bash
# Copy service file
sudo cp xhs-agent.service /etc/systemd/system/

# Enable and start
sudo systemctl daemon-reload
sudo systemctl enable xhs-agent
sudo systemctl start xhs-agent

# View logs
journalctl -u xhs-agent -f
```

## Troubleshooting

### Cookie Expired

```
Error: Cookie validation failed - Login indicator not found
```

**Solution:** Re-extract cookies from your browser and update `.env`

### Rate Limit Reached

```
Hourly limit reached (20 searches/hour)
```

**Solution:** Wait for the next hour or adjust `maxSearchesPerHour` in config

### No Leads Found

Possible reasons:
1. Keywords not matching relevant posts
2. All posts filtered out by comment count range
3. All posts classified as negative
4. Comments don't show purchase intent

**Solution:** Adjust keywords in config or lower `minPotential` threshold

## Development

### Project Structure

```
xhs-insurance-agent/
├── src/
│   ├── crawler/          # XHS browser automation
│   │   ├── xhs-client.ts     # Cookie management
│   │   ├── search.ts         # Post search
│   │   ├── comment-fetcher.ts # Comment extraction
│   │   └── rate-limiter.ts   # Anti-detection
│   ├── pipeline/         # Classification pipeline
│   │   ├── prefilter.ts      # Engagement filtering
│   │   ├── title-classifier.ts
│   │   ├── comment-classifier.ts
│   │   └── lead-aggregator.ts
│   ├── notifier/         # Feishu notifications
│   ├── scheduler/        # Cron scheduling
│   ├── storage/          # SQLite database
│   └── index.ts          # Main entry point
├── config/
│   ├── config.json       # Main configuration
│   └── prompts.json      # LLM prompts
├── data/
│   ├── leads.db          # SQLite database
│   └── logs/             # Application logs
└── poc/                  # Proof of concept scripts
```

### Build

```bash
pnpm build
```

### Run POC Scripts

```bash
pnpm poc:crawl       # Test crawler
pnpm poc:classify    # Test classification
pnpm poc:notify:feishu  # Test Feishu notification
```

## License

Private project - All rights reserved
