/**
 * Search functionality for XHS Crawler
 *
 * Extracts post data from window.__INITIAL_STATE__ on search results page.
 * Returns typed RawPost objects with all required fields.
 */

import { Page } from 'playwright';
import { RawPost } from '../storage/models.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('crawler');

export interface SearchOptions {
  keyword: string;
  maxResults?: number;
  minComments?: number;
  maxComments?: number;
}

/**
 * Search posts on XHS
 */
export async function searchPosts(page: Page, options: SearchOptions): Promise<RawPost[]> {
  const { keyword, maxResults = 50, minComments = 0, maxComments = Infinity } = options;

  logger.info('Searching posts', { keyword, maxResults });

  const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed`;

  try {
    await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 30000 });

    // Wait for __INITIAL_STATE__ to be populated
    await page.waitForFunction(
      () => {
        return (
          (window as any).__INITIAL_STATE__ !== undefined &&
          (window as any).__INITIAL_STATE__?.search?.feeds !== undefined
        );
      },
      { timeout: 30000 }
    );

    // Extract post data from window.__INITIAL_STATE__
    const posts = await page.evaluate(
      ({ kw, minC, maxC }: { kw: string; minC: number; maxC: number }) => {
        const state = (window as any).__INITIAL_STATE__;
        if (!state?.search?.feeds) return [];

        const feedsData = state.search.feeds.value || state.search.feeds._value || [];

        return feedsData
          .map((feed: any) => {
            const noteCard = feed.noteCard || {};
            const user = noteCard.user || {};
            const interactInfo = noteCard.interactInfo || {};
            const commentCount = parseInt(interactInfo.commentCount) || 0;

            // Filter by comment count
            if (commentCount < minC || commentCount > maxC) {
              return null;
            }

            return {
              id: feed.id || '',
              noteId: feed.id || '',
              displayTitle: noteCard.displayTitle || '',
              desc: noteCard.desc || '',
              type: noteCard.type || '',
              likedCount: parseInt(interactInfo.likedCount) || 0,
              commentCount,
              collectedCount: parseInt(interactInfo.collectedCount) || 0,
              user: user.nickname
                ? {
                    nickname: user.nickname || user.nickName || '',
                    userId: user.userId || '',
                  }
                : undefined,
              xsecToken: feed.xsecToken || '',
              keyword: kw,
              discoveredAt: new Date().toISOString(),
              postUrl: `https://www.xiaohongshu.com/explore/${feed.id}`,
            };
          })
          .filter((p: RawPost | null) => p !== null && p.displayTitle.length > 0);
      },
      { kw: keyword, minC: minComments, maxC: maxComments }
    );

    // Limit results
    const limitedPosts = posts.slice(0, maxResults);

    logger.info('Search completed', {
      keyword,
      found: posts.length,
      filtered: limitedPosts.length,
    });

    return limitedPosts;
  } catch (error) {
    logger.error('Search failed', String(error), { keyword });
    throw error;
  }
}

export default searchPosts;
