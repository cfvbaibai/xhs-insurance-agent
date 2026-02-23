/**
 * Comment Fetcher for XHS Crawler
 *
 * Extracts comments from XHS posts by navigating via search results
 * (NOT direct /explore/ URL - this is important for anti-detection).
 *
 * Process:
 * 1. Navigate to search results with a keyword from the title
 * 2. Find the post in search results
 * 3. Click through to detail page
 * 4. Extract comments from DOM
 */

import { Page } from 'playwright';
import { RawComment } from '../storage/models.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('crawler');

export interface CommentFetchOptions {
  noteId: string;
  postTitle: string;
  maxComments?: number;
}

/**
 * Fetch comments from a post
 */
export async function fetchComments(
  page: Page,
  options: CommentFetchOptions
): Promise<RawComment[]> {
  const { noteId, postTitle, maxComments = 50 } = options;

  logger.info('Fetching comments', {
    noteId,
    title: postTitle.slice(0, 30) + '...',
  });

  try {
    // Step 1: Generate search keyword from title
    const searchKeyword = postTitle
      .slice(0, 20)
      .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '');
    const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(searchKeyword)}`;

    logger.debug('Navigating to search results', { searchUrl });

    await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);

    // Step 2: Find the post URL and navigate
    const postUrl = await page.evaluate((targetNoteId: string) => {
      const state = (window as any).__INITIAL_STATE__;
      if (!state?.search?.feeds) return null;

      const feeds = state.search.feeds.value || state.search.feeds._value || [];
      const feedIndex = feeds.findIndex((f: any) => f.id === targetNoteId || f.noteId === targetNoteId);

      if (feedIndex === -1) return null;

      // Find the correct <a> with /search_result/ href (not /explore/)
      const postItems = document.querySelectorAll('section.note-item');
      const postItem = postItems[feedIndex];
      if (!postItem) return null;

      const links = postItem.querySelectorAll('a');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        if (href.includes('/search_result/')) {
          return link.href;
        }
      }
      return null;
    }, noteId);

    if (!postUrl) {
      logger.warn('Post not found in search results', { noteId });
      return [];
    }

    logger.debug('Navigating to post detail page', { postUrl });

    await page.goto(postUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(3000);

    // Step 3: Extract comments from DOM
    const result = await page.evaluate((maxCmnts: number) => {
      const debug: any = {};

      // Check for various comment containers
      debug.hasCommentsContainer = !!document.querySelector('div.comments-container');
      debug.hasCommentsEl = !!document.querySelector('.comments-el');
      debug.hasCommentsClass = !!document.querySelector('[class*="comments"]');

      // Find the comment container
      const container = document.querySelector('div.comments-container, .comments-container');
      if (!container) {
        return { comments: [], debug };
      }

      // Find all comment elements
      const commentEls = container.querySelectorAll(
        '.comment-item, .comment, [class*="comment-item"], [class*="comment-item-content"]'
      );
      debug.commentElementsFound = commentEls.length;

      const results: any[] = [];
      let commentIndex = 0;

      commentEls.forEach((el) => {
        if (commentIndex >= maxCmnts) return;

        // Extract comment content
        const contentEl =
          el.querySelector('.content, .comment-content, [class*="content"], [class*="text"]') ||
          el;
        const content = contentEl?.textContent?.trim() || '';

        // Extract author name
        const authorEl =
          el.querySelector('.nickname, .name, .author, [class*="name"], [class*="nickname"]') ||
          el.querySelector('.user-info, [class*="user"]');
        const author = authorEl?.textContent?.trim() || 'Unknown';

        // Extract like count
        const likeEl = el.querySelector('.like-count, [class*="like"], [class*="praise"]');
        const likedCount = likeEl ? parseInt(likeEl.textContent || '0') : 0;

        // Filter out invalid comments
        if (
          content.length > 1 &&
          content.length < 500 &&
          content !== author &&
          !content.includes('查看更多') &&
          !content.includes('展开')
        ) {
          results.push({
            id: `comment_${Date.now()}_${commentIndex}`,
            content: content.slice(0, 500),
            authorName: author.slice(0, 100),
            authorId: '',
            likedCount,
            createdAt: undefined,
          });
          commentIndex++;
        }
      });

      return { comments: results, debug };
    }, maxComments);

    logger.debug('Comment extraction debug', result.debug);

    logger.info('Comments extracted', {
      noteId,
      count: result.comments.length,
    });

    return result.comments;
  } catch (error) {
    logger.error('Failed to fetch comments', String(error), { noteId, postTitle: postTitle.slice(0, 50) });
    return [];
  }
}

export default fetchComments;
