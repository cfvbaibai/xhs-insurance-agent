# Product Requirements Document (PRD)
## Xiaohongshu Insurance Lead Discovery Agent

**Version**: 0.1 (MVP)
**Date**: 2025-02-17
**Author**: [Your Name]
**Role**: AIA Insurance Sales Agent

---

## 1. Executive Summary

An AI-powered agent that automatically discovers high-potential leads on Xiaohongshu (小红书) by monitoring posts and comments related to life insurance products. The agent identifies users with questions or concerns about insurance, enabling the sales agent to provide professional responses and convert them into potential customers.

**MVP Scope**: Discovery and curation only. Manual response by the agent.

---

## 2. Problem Statement

As an AIA insurance sales agent, finding qualified leads is time-consuming. Xiaohongshu has millions of users discussing insurance-related topics, but manually searching and filtering through posts is inefficient. There is a need for an automated system that:

1. Discovers relevant discussions about insurance
2. Filters for high-conversion-potential opportunities
3. Delivers actionable leads to the agent

---

## 3. Goals & Success Metrics

### Primary Goals
1. **Discover** insurance-related posts and comments with high conversion potential
2. **Filter** out promotional content, focus on genuine questions/needs
3. **Deliver** curated leads via Feishu notifications

### Success Metrics (MVP)
| Metric | Target | Notes |
|--------|--------|-------|
| Relevant posts discovered/day | 10-50 | Quality over quantity |
| False positive rate | < 30% | Posts flagged but not useful |
| Time saved vs manual search | > 80% | Core value proposition |
| System uptime | > 95% | Reliable operation |

---

## 4. Target Keywords & Topics

### Primary Keywords (High Intent)
```
人寿保险, 终身寿险, 定期寿险, 重疾险, 医疗险, 意外险
储蓄险, 年金, 增额终身寿, 养老规划, 退休金, 养老保险
```

### Secondary Keywords (Context)
```
保险理赔, 保险坑, 保险推荐, 买保险, 保险对比
友邦, AIA, 平安, 中国人寿, 太平洋保险 (competitor mentions)
宝宝保险, 家庭保障, 收入保障
```

### Negative Keywords (Exclude)
```
招聘, 招人, 代理人, 兼职, 求职 (recruitment posts)
```

---

## 5. Feature Requirements

### 5.1 Core Features (MVP)

#### F1: Xiaohongshu Search & Crawl
- **Description**: Search and retrieve posts/comments based on keywords
- **Input**: Cookie-based authentication (user's personal account)
- **Output**: Raw post/comment data with metadata
- **Frequency**: Configurable (default: every 2-4 hours)
- **Rate Limiting**: Respect platform limits to avoid detection

#### F2: Content Analysis & Filtering
- **Description**: AI-powered analysis to identify high-potential leads
- **Criteria**:
  - Is this a question or genuine concern? (not promotional)
  - Is the user actively seeking advice?
  - Is the topic within agent's expertise?
  - What is the estimated conversion potential?
- **Output**: Scored and categorized leads

#### F3: Lead Prioritization
- **Description**: Rank discovered leads by conversion potential
- **Scoring Factors**:
  - Recency (newer = higher priority)
  - Engagement (comments/likes indicate active discussion)
  - Intent signal strength
  - User profile signals (if available)

#### F4: Feishu Notification
- **Description**: Push curated leads to Feishu for easy access
- **Format**: Card message with post summary, link, and AI analysis
- **Grouping**: Batch notifications (e.g., top 10 leads every 4 hours)

#### F5: Local Data Storage
- **Description**: Store discovered posts for history and analysis
- **Format**: SQLite database (single file, no setup)
- **Retention**: 30 days default, configurable

### 5.2 Future Features (Post-MVP)
- F6: Response drafting assistance
- F7: Multi-account support
- F8: Web dashboard for lead management
- F9: Response tracking and conversion analytics
- F10: Competitor monitoring

---

## 6. Technical Architecture

### 6.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     XHS Insurance Agent                     │
├─────────────────────────────────────────────────────────────┤
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐   │
│  │   Crawler    │───▶│   Analyzer   │───▶│  Notifier    │   │
│  │   Module     │    │   (AI/LLM)   │    │  (Feishu)    │   │
│  └──────────────┘    └──────────────┘    └──────────────┘   │
│         │                   │                   │           │
│         └───────────────────┴───────────────────┘           │
│                             │                               │
│                    ┌────────▼────────┐                      │
│                    │  SQLite Storage │                      │
│                    └─────────────────┘                      │
└─────────────────────────────────────────────────────────────┘
```

### 6.2 Technology Stack (MVP)

| Component | Technology | Rationale |
|-----------|------------|-----------|
| Language | Python 3.10+ | Rich ecosystem for web scraping, AI |
| Crawler | httpx + beautifulsoup4 or playwright | Async, stealth-capable |
| AI Analysis | Pluggable LLM (GLM-5/MiniMax/Kimi/Qwen) | Intent classification, scoring |
| Database | SQLite | Zero-config, single file |
| Notifications | Feishu Webhook API | Direct push notifications |
| Scheduler | Python asyncio / APScheduler | Built-in, no external deps |
| Config | YAML or TOML | Human-readable |

### 6.3 Project Structure

```
xhs-insurance-agent/
├── src/
│   ├── __init__.py
│   ├── main.py                 # Entry point
│   ├── crawler/
│   │   ├── __init__.py
│   │   ├── xhs_client.py       # XHS API/client
│   │   └── search.py           # Search logic
│   ├── analyzer/
│   │   ├── __init__.py
│   │   ├── base.py              # Abstract base class for LLM providers
│   │   ├── providers/
│   │   │   ├── __init__.py
│   │   │   ├── zhipu.py         # Z.AI GLM
│   │   │   ├── minimax.py       # MiniMax
│   │   │   ├── moonshot.py      # Kimi/Moonshot
│   │   │   ├── qwen.py          # Qwen/Alibaba
│   │   │   └── openai.py        # OpenAI-compatible
│   │   ├── intent_classifier.py
│   │   └── lead_scorer.py
│   ├── notifier/
│   │   ├── __init__.py
│   │   └── feishu.py           # Feishu webhook
│   ├── storage/
│   │   ├── __init__.py
│   │   └── database.py         # SQLite operations
│   └── config.py               # Configuration loader
├── config/
│   ├── config.yaml             # Main config
│   └── keywords.yaml           # Keywords list
├── data/
│   └── leads.db                # SQLite database (gitignored)
├── tests/
│   └── ...
├── requirements.txt
├── Dockerfile                  # For deployment
├── docker-compose.yml
└── README.md
```

---

## 7. Data Model

### 7.1 Post Schema

```sql
CREATE TABLE posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    xhs_id TEXT UNIQUE NOT NULL,        -- Xiaohongshu post ID
    post_type TEXT,                      -- 'post' or 'comment'
    keyword_matched TEXT,                -- Which keyword triggered
    title TEXT,
    content TEXT,
    author_id TEXT,
    author_name TEXT,
    likes INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    published_at DATETIME,
    discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    analysis_score REAL,                 -- Conversion potential 0-1
    analysis_category TEXT,              -- 'question', 'complaint', 'discussion'
    analysis_summary TEXT,               -- AI-generated summary
    notification_sent BOOLEAN DEFAULT FALSE,
    parent_post_id TEXT,                 -- For comments, the parent post ID
    raw_data TEXT                        -- JSON of original response
);
```

---

## 8. Configuration

### 8.1 Main Configuration (config.yaml)

```yaml
# XHS Configuration
xhs:
  cookies: "${XHS_COOKIES}"  # Environment variable
  search_interval_hours: 4
  max_posts_per_search: 50

# Keywords
keywords:
  file: config/keywords.yaml

# AI Analysis (Pluggable - support multiple providers)
analyzer:
  provider: "zhipu"  # Options: zhipu, minimax, moonshot, qwen, openai
  model: "glm-5"     # Provider-specific model name
  api_key: "${LLM_API_KEY}"
  api_base: "${LLM_API_BASE:-}"  # Optional, for custom endpoints
  min_score_threshold: 0.5

# Feishu Notification
feishu:
  webhook_url: "${FEISHU_WEBHOOK}"
  batch_size: 10
  notification_interval_hours: 4

# Storage
storage:
  database_path: "data/leads.db"
  retention_days: 30

# Logging
logging:
  level: INFO
  file: logs/agent.log
```

---

## 9. Deployment Options

### Option A: Docker (Recommended)
- Single container, easy deployment
- Works on Linux, Windows, Mac
- Includes all dependencies

### Option B: Native Python
- Direct Python execution
- Better for development/debugging
- Requires Python environment setup

### Option C: Systemd Service (Linux)
- Auto-start on boot
- Automatic restart on failure
- Log management

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| XHS account ban | Medium | High | Rate limiting, human-like behavior, backup account |
| XHS API changes | Medium | Medium | Modular crawler design, fallback to scraping |
| High false positive rate | Medium | Medium | Iterative tuning, user feedback loop |
| Cookie expiration | High | Low | Automated refresh detection, manual renewal alert |
| Feishu API limits | Low | Low | Batch notifications, rate limiting |

---

## 11. Open Questions

1. ~~**Lead scoring model**: Should we train a custom model or use prompt-based classification?~~ → **Using Z.AI GLM-5**
2. **Response templates**: Even for MVP, should we pre-draft responses for common question types?
3. **Geographic focus**: Any specific regions/cities to prioritize?
4. **Product focus**: Any specific AIA products to highlight?
5. ~~**Compliance**: Any AIA guidelines on social media engagement we should incorporate?~~ → **N/A**

---

## 12. Roadmap

### Phase 1: MVP (Current)
- [ ] Basic XHS crawler with cookie auth
- [ ] Keyword-based search
- [ ] AI-powered intent classification
- [ ] SQLite storage
- [ ] Feishu notifications

### Phase 2: Enhanced Discovery
- [ ] Improved lead scoring with feedback loop
- [ ] Hashtag monitoring
- [ ] Competitor post tracking
- [ ] User profile analysis

### Phase 3: Response Assistance
- [ ] Response drafting
- [ ] Template management
- [ ] Response quality scoring

### Phase 4: Analytics & Optimization
- [ ] Conversion tracking
- [ ] Dashboard
- [ ] A/B testing for response strategies

---

## 13. Appendix

### A. Feishu Webhook Setup
1. Open Feishu app, create a new group or use existing
2. Go to Group Settings (群设置) → Bots (群机器人) → Add Bot (添加机器人)
3. Select "Custom Bot" (自定义机器人)
4. Give it a name (e.g., "XHS Insurance Agent")
5. Copy the **Webhook URL** (format: `https://open.feishu.cn/open-apis/bot/v2/hook/xxx`)
6. (Optional) Enable signature verification for security
7. Add the webhook URL to `config.yaml` or `FEISHU_WEBHOOK` env variable

### B. XHS Cookie Extraction
1. Log in to Xiaohongshu web version
2. Open browser developer tools (F12)
3. Go to Application > Cookies > xiaohongshu.com
4. Copy required cookies (a1, web_session, etc.)
5. Format as cookie string or JSON

---

*Document End*
