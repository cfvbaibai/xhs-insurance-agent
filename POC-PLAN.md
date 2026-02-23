# POC Plan: Xiaohongshu Insurance Agent

This document outlines the Proof of Concept (POC) steps to validate the technical feasibility of the XHS Insurance Agent before full implementation.

---

## POC Overview

| POC | Goal | Priority | Estimated Effort |
|-----|------|----------|------------------|
| POC 1.1 | XHS Cookie Authentication & Basic Search | Critical | 1-2 hours |
| POC 1.2 | XHS Search & Data Extraction | Critical | 2-3 hours |
| POC 2 | LLM Intent Classification | High | 1-2 hours |
| POC 3 | Feishu Webhook Notification | Low | 30 min |

**Recommended Order**: POC 1.1 → POC 1.2 → POC 2 → POC 3

---

## POC 1.1: XHS Cookie Authentication & Basic Search

### Goal
Verify that we can make authenticated requests to Xiaohongshu's web API and retrieve search results.

### Prerequisites
- A Xiaohongshu account (your personal account)
- Python 3.10+ installed
- Basic understanding of browser developer tools

### Step 1: Extract XHS Cookies

1. Open Chrome/Edge and go to https://www.xiaohongshu.com
2. Log in to your account
3. Open Developer Tools (F12 or Ctrl+Shift+I)
4. Go to **Application** tab → **Cookies** → `https://www.xiaohongshu.com`
5. Find and copy the following cookie values:
   - `a1` (main auth token)
   - `web_session` (session token)
   - `gid` (group ID)
   - `webId` (web identifier)

6. Store them in a file or environment variable

### Step 2: Create Test Script

Create file `poc/xhs_auth_test.py`:

```python
"""
POC 1.1: Test XHS Cookie Authentication and Basic Search
"""
import httpx
import json

# Configuration - Replace with your actual cookies
COOKIES = {
    "a1": "YOUR_A1_COOKIE_HERE",
    "web_session": "YOUR_WEB_SESSION_HERE",
    "gid": "YOUR_GID_HERE",
    "webId": "YOUR_WEBID_HERE",
}

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Origin": "https://www.xiaohongshu.com",
    "Referer": "https://www.xiaohongshu.com/",
}

def test_search(keyword: str = "人寿保险"):
    """Test search API endpoint"""

    url = "https://www.xiaohongshu.com/api/search/web/v1"

    params = {
        "keyword": keyword,
        "page": 1,
        "page_size": 20,
        "search_id": "test_search_001",
        "sort": "general",  # or "time_descending" for latest
    }

    print(f"Testing search for: {keyword}")
    print(f"URL: {url}")
    print("-" * 50)

    with httpx.Client(cookies=COOKIES, headers=HEADERS, timeout=30) as client:
        try:
            response = client.get(url, params=params)

            print(f"Status Code: {response.status_code}")
            print(f"Response Headers: {dict(response.headers)}")
            print("-" * 50)

            if response.status_code == 200:
                data = response.json()

                # Pretty print the response
                print("Response JSON:")
                print(json.dumps(data, indent=2, ensure_ascii=False))

                # Check if we got results
                if data.get("success"):
                    items = data.get("data", {}).get("items", [])
                    print(f"\n✅ SUCCESS: Found {len(items)} items")

                    # Show first few items
                    for i, item in enumerate(items[:3]):
                        note = item.get("note", {})
                        print(f"\n--- Item {i+1} ---")
                        print(f"  Title: {note.get('title', 'N/A')}")
                        print(f"  Type: {note.get('type', 'N/A')}")
                        print(f"  Likes: {note.get('liked_count', 'N/A')}")
                else:
                    print(f"\n❌ API returned failure: {data.get('msg', 'Unknown error')}")

            elif response.status_code == 401:
                print("❌ Authentication failed. Cookies may be expired or invalid.")
            elif response.status_code == 403:
                print("❌ Access forbidden. May need additional headers or cookies.")
            elif response.status_code == 461:
                print("❌ Rate limited or blocked. Wait before trying again.")
            else:
                print(f"❌ Unexpected status code: {response.status_code}")
                print(f"Response: {response.text[:500]}")

        except httpx.RequestError as e:
            print(f"❌ Request error: {e}")
        except json.JSONDecodeError as e:
            print(f"❌ JSON decode error: {e}")
            print(f"Response text: {response.text[:500]}")

if __name__ == "__main__":
    test_search("人寿保险")
```

### Step 3: Run the Test

```bash
# Install dependencies
pip install httpx

# Run the test
python poc/xhs_auth_test.py
```

### Success Criteria
- [ ] HTTP 200 response
- [ ] Valid JSON response with `success: true`
- [ ] At least 10 items in the search results
- [ ] Can see post titles and metadata

### Troubleshooting

| Issue | Possible Cause | Solution |
|-------|----------------|----------|
| 401 Unauthorized | Cookies expired or invalid | Re-extract cookies from browser |
| 403 Forbidden | Missing headers or anti-bot | Add more headers, try with playwright |
| 461 Rate Limited | Too many requests | Wait 1 hour, reduce request frequency |
| Empty results | Keyword not found | Try different keywords |
| JSON decode error | Response not JSON | Check if redirected to login page |

---

## POC 1.2: XHS Search & Data Extraction

### Goal
Build a minimal working crawler that can search for multiple keywords and extract structured data.

### Step 1: Create Crawler Module

Create file `poc/xhs_crawler.py`:

```python
"""
POC 1.2: Minimal XHS Crawler for Data Extraction
"""
import httpx
import json
import time
import random
from dataclasses import dataclass
from typing import Optional
from datetime import datetime

@dataclass
class XHSPost:
    """Data class for a Xiaohongshu post"""
    post_id: str
    title: str
    content: Optional[str]
    author_name: str
    author_id: str
    likes: int
    comments: int
    collects: int
    type: str
    keyword: str
    discovered_at: datetime

    def to_dict(self):
        return {
            "post_id": self.post_id,
            "title": self.title,
            "content": self.content,
            "author_name": self.author_name,
            "author_id": self.author_id,
            "likes": self.likes,
            "comments": self.comments,
            "collects": self.collects,
            "type": self.type,
            "keyword": self.keyword,
            "discovered_at": self.discovered_at.isoformat(),
        }


class XHSCrawler:
    """Minimal XHS crawler class"""

    BASE_URL = "https://www.xiaohongshu.com"

    def __init__(self, cookies: dict):
        self.cookies = cookies
        self.headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Origin": self.BASE_URL,
            "Referer": f"{self.BASE_URL}/",
        }
        self.client = httpx.Client(
            cookies=self.cookies,
            headers=self.headers,
            timeout=30,
            follow_redirects=True
        )

    def search(self, keyword: str, page: int = 1, page_size: int = 20) -> list[XHSPost]:
        """Search for posts by keyword"""

        url = f"{self.BASE_URL}/api/search/web/v1"

        params = {
            "keyword": keyword,
            "page": page,
            "page_size": page_size,
            "search_id": f"search_{int(time.time())}",
            "sort": "general",
        }

        response = self.client.get(url, params=params)

        if response.status_code != 200:
            print(f"Error: Status {response.status_code}")
            return []

        data = response.json()

        if not data.get("success"):
            print(f"API Error: {data.get('msg', 'Unknown')}")
            return []

        posts = []
        items = data.get("data", {}).get("items", [])

        for item in items:
            note = item.get("note", {})
            if not note:
                continue

            post = XHSPost(
                post_id=note.get("id", ""),
                title=note.get("title", "") or note.get("display_title", ""),
                content=note.get("desc", ""),
                author_name=note.get("user", {}).get("nickname", ""),
                author_id=note.get("user", {}).get("id", ""),
                likes=note.get("liked_count", 0),
                comments=note.get("comment_count", 0),
                collects=note.get("collected_count", 0),
                type=note.get("type", "unknown"),
                keyword=keyword,
                discovered_at=datetime.now(),
            )
            posts.append(post)

        return posts

    def close(self):
        self.client.close()


def run_crawler(keywords: list[str], output_file: str = "poc/results.json"):
    """Run crawler for multiple keywords"""

    # Replace with your actual cookies
    cookies = {
        "a1": "YOUR_A1_COOKIE_HERE",
        "web_session": "YOUR_WEB_SESSION_HERE",
        "gid": "YOUR_GID_HERE",
        "webId": "YOUR_WEBID_HERE",
    }

    crawler = XHSCrawler(cookies)
    all_posts = []

    try:
        for keyword in keywords:
            print(f"\nSearching for: {keyword}")

            posts = crawler.search(keyword, page=1, page_size=20)
            print(f"  Found {len(posts)} posts")

            all_posts.extend(posts)

            # Random delay to avoid rate limiting (3-6 seconds)
            delay = random.uniform(3, 6)
            print(f"  Waiting {delay:.1f}s before next request...")
            time.sleep(delay)

    finally:
        crawler.close()

    # Save results
    results = [p.to_dict() for p in all_posts]

    with open(output_file, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)

    print(f"\n{'='*50}")
    print(f"Total posts collected: {len(all_posts)}")
    print(f"Results saved to: {output_file}")

    return all_posts


if __name__ == "__main__":
    # Test keywords
    keywords = [
        "人寿保险",
        "重疾险",
        "储蓄险",
        "养老保险",
        "买保险推荐",
    ]

    run_crawler(keywords)
```

### Step 2: Run the Crawler

```bash
python poc/xhs_crawler.py
```

### Success Criteria
- [ ] Successfully search 5+ keywords
- [ ] Extract 50+ posts total
- [ ] Data saved to JSON file
- [ ] No rate limiting or blocking encountered

---

## POC 2: LLM Intent Classification

### Goal
Verify that Z.AI GLM-5 can accurately classify insurance posts by intent.

### Prerequisites
- Z.AI API key (from your coding plan subscription)
- Sample posts from POC 1.2

### Step 1: Create Classification Script

Create file `poc/llm_classifier.py`:

```python
"""
POC 2: Test LLM Intent Classification for Insurance Posts
"""
import httpx
import json

# Configuration
ZHIPU_API_KEY = "YOUR_ZHIPU_API_KEY_HERE"
ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"

SYSTEM_PROMPT = """你是一个专业的保险内容分析师。你的任务是分析小红书上关于保险的帖子或评论，判断其意图和潜在的商业价值。

请分析用户的内容，并返回以下信息：
1. intent: 意图类型 (question/complaint/discussion/promotion/other)
2. confidence: 置信度 (0.0-1.0)
3. conversion_potential: 转化潜力 (0.0-1.0)
4. summary: 一句话总结
5. suggested_action: 建议行动 (respond/monitor/ignore)

返回JSON格式，不要有其他内容。"""

USER_PROMPT_TEMPLATE = """请分析以下小红书内容：

标题：{title}
内容：{content}
点赞数：{likes}
评论数：{comments}

请判断这个内容是否值得保险代理人回复。"""


def classify_post(title: str, content: str, likes: int = 0, comments: int = 0) -> dict:
    """Classify a post using GLM-5"""

    headers = {
        "Authorization": f"Bearer {ZHIPU_API_KEY}",
        "Content-Type": "application/json",
    }

    user_prompt = USER_PROMPT_TEMPLATE.format(
        title=title,
        content=content or "(无内容)",
        likes=likes,
        comments=comments,
    )

    payload = {
        "model": "glm-5",
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.3,  # Lower temperature for more consistent output
        "max_tokens": 500,
    }

    response = httpx.post(
        ZHIPU_API_URL,
        headers=headers,
        json=payload,
        timeout=30,
    )

    if response.status_code != 200:
        print(f"API Error: {response.status_code}")
        print(response.text)
        return None

    data = response.json()
    content = data.get("choices", [{}])[0].get("message", {}).get("content", "")

    try:
        # Parse JSON response
        result = json.loads(content)
        return result
    except json.JSONDecodeError:
        print(f"Failed to parse LLM response: {content}")
        return {"raw_response": content}


def test_classification():
    """Test classification on sample posts"""

    # Sample posts for testing
    test_posts = [
        {
            "title": "想给宝宝买重疾险，有什么推荐吗？",
            "content": "宝宝6个月了，想买重疾险，但是不知道选哪个好，有没有懂行的朋友推荐一下？",
            "likes": 50,
            "comments": 30,
        },
        {
            "title": "避坑！XX保险理赔太难了",
            "content": "买了XX保险，理赔的时候各种推脱，大家千万别买！",
            "likes": 200,
            "comments": 100,
        },
        {
            "title": "保险代理人日常",
            "content": "今天又签了一单，感谢客户信任！加油！",
            "likes": 30,
            "comments": 10,
        },
        {
            "title": "储蓄险真的划算吗？",
            "content": "最近有人给我推荐储蓄险，说比银行存款划算，是真的吗？有没有懂行的分析一下？",
            "likes": 100,
            "comments": 80,
        },
        {
            "title": "30岁买养老保险早吗？",
            "content": "今年30岁，想开始规划养老，买养老保险是不是太早了？大家有什么建议？",
            "likes": 80,
            "comments": 50,
        },
    ]

    print("Testing LLM Classification...")
    print("=" * 60)

    for i, post in enumerate(test_posts, 1):
        print(f"\n--- Test {i} ---")
        print(f"Title: {post['title']}")

        result = classify_post(
            title=post["title"],
            content=post["content"],
            likes=post["likes"],
            comments=post["comments"],
        )

        if result:
            print(f"Intent: {result.get('intent', 'N/A')}")
            print(f"Confidence: {result.get('confidence', 'N/A')}")
            print(f"Conversion Potential: {result.get('conversion_potential', 'N/A')}")
            print(f"Summary: {result.get('summary', 'N/A')}")
            print(f"Suggested Action: {result.get('suggested_action', 'N/A')}")


if __name__ == "__main__":
    test_classification()
```

### Step 2: Run Classification Test

```bash
python poc/llm_classifier.py
```

### Success Criteria
- [ ] API returns valid responses
- [ ] Intent classification makes sense for test cases
- [ ] Conversion potential scoring is reasonable
- [ ] >80% accuracy on test cases (manual evaluation)

### Notes on Z.AI API

- **API Endpoint**: `https://open.bigmodel.cn/api/paas/v4/chat/completions`
- **Authentication**: Bearer token in Authorization header
- **Model**: `glm-5` (or `glm-4` for better quality)
- **Documentation**: https://open.bigmodel.cn/dev/api

---

## POC 3: Feishu Webhook Notification

### Goal
Verify we can send formatted messages to Feishu.

### Step 1: Create Feishu Webhook

1. Open Feishu app
2. Create a new group or use existing
3. Go to Group Settings → Bots → Add Bot → Custom Bot
4. Name it "XHS Insurance Agent"
5. Copy the webhook URL

### Step 2: Create Test Script

Create file `poc/feishu_test.py`:

```python
"""
POC 3: Test Feishu Webhook Notification
"""
import httpx
import json

FEISHU_WEBHOOK_URL = "YOUR_FEISHU_WEBHOOK_URL_HERE"


def send_text_message(text: str):
    """Send a simple text message"""
    payload = {
        "msg_type": "text",
        "content": {
            "text": text
        }
    }

    response = httpx.post(FEISHU_WEBHOOK_URL, json=payload, timeout=10)

    print(f"Status: {response.status_code}")
    print(f"Response: {response.text}")
    return response.status_code == 200


def send_card_message(title: str, content: str, posts: list[dict]):
    """Send a card message with post summaries"""

    # Build card content
    elements = [
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": f"**{title}**\n{content}"
            }
        },
        {
            "tag": "hr"
        }
    ]

    for post in posts[:5]:  # Max 5 posts per card
        elements.append({
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": f"**{post['title']}**\n"
                           f"👍 {post['likes']} 💬 {post['comments']}\n"
                           f"[查看原文](https://www.xiaohongshu.com/explore/{post['post_id']})"
            }
        })

    payload = {
        "msg_type": "interactive",
        "card": {
            "config": {
                "wide_screen_mode": True
            },
            "header": {
                "title": {
                    "tag": "plain_text",
                    "content": "🛡️ XHS Insurance Lead Discovery"
                },
                "template": "blue"
            },
            "elements": elements
        }
    }

    response = httpx.post(FEISHU_WEBHOOK_URL, json=payload, timeout=10)

    print(f"Status: {response.status_code}")
    print(f"Response: {response.text}")
    return response.status_code == 200


def test_feishu():
    """Test Feishu notifications"""

    print("Testing Feishu Webhook...")
    print("=" * 50)

    # Test 1: Simple text message
    print("\n1. Sending text message...")
    send_text_message("🧪 XHS Insurance Agent - Test Message\n\nIf you see this, the webhook is working!")

    # Test 2: Card message with mock posts
    print("\n2. Sending card message...")
    mock_posts = [
        {
            "title": "想给宝宝买重疾险，有什么推荐吗？",
            "likes": 50,
            "comments": 30,
            "post_id": "test123"
        },
        {
            "title": "储蓄险真的划算吗？",
            "likes": 100,
            "comments": 80,
            "post_id": "test456"
        },
    ]

    send_card_message(
        title="新发现的高潜力客户",
        content="共发现 2 个待回复的帖子",
        posts=mock_posts
    )


if __name__ == "__main__":
    test_feishu()
```

### Step 3: Run the Test

```bash
python poc/feishu_test.py
```

### Success Criteria
- [ ] Text message appears in Feishu group
- [ ] Card message renders correctly
- [ ] Links are clickable

---

## POC Results Template

After completing each POC, document your results:

### POC 1.1 Results
- Date: ___________
- Status: [ ] Success [ ] Partial [ ] Failed
- Posts Retrieved: _____
- Issues Encountered: ________________________________
- Notes: ________________________________

### POC 1.2 Results
- Date: ___________
- Status: [ ] Success [ ] Partial [ ] Failed
- Total Posts: _____
- Keywords Tested: _____
- Issues Encountered: ________________________________
- Notes: ________________________________

### POC 2 Results
- Date: ___________
- Status: [ ] Success [ ] Partial [ ] Failed
- Accuracy Estimate: _____%
- Issues Encountered: ________________________________
- Notes: ________________________________

### POC 3 Results
- Date: ___________
- Status: [ ] Success [ ] Partial [ ] Failed
- Issues Encountered: ________________________________
- Notes: ________________________________

---

## Next Steps After POC

Once all POCs are successful:

1. **Review results** and identify any issues
2. **Update PRD** with lessons learned
3. **Begin full implementation** following the architecture in PRD.md
4. **Set up proper project structure** with tests and documentation

---

*Document End*
