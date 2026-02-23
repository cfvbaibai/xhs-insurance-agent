/**
 * XHS Crawler Module
 *
 * Exports all crawler functionality:
 * - XHSClient: Browser automation client with cookie management
 * - searchPosts: Search posts by keyword
 * - fetchComments: Extract comments from posts
 * - RateLimiter: Rate limiting for safe crawling
 */

export { XHSClient } from './xhs-client.js';
export { searchPosts } from './search.js';
export { fetchComments } from './comment-fetcher.js';
export { RateLimiter } from './rate-limiter.js';

export type {
  CookieValidationResult,
} from './xhs-client.js';

export type {
  SearchOptions,
} from './search.js';

export type {
  CommentFetchOptions,
} from './comment-fetcher.js';

export type {
  RateLimitCheck,
  RateLimitStatus,
} from './rate-limiter.js';
