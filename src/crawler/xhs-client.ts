/**
 * XHS Browser Automation Client
 *
 * Handles browser automation for Xiaohongshu (小红书) with:
 * - Cookie management from file or environment variables
 * - Cookie validation before operations
 * - Auto-stop on cookie expiry
 * - Human-like browser behavior
 */

import { chromium, Browser, BrowserContext, Page, Cookie } from 'playwright';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { createLogger } from '../utils/logger.js';
import { getConfig } from '../config/index.js';

const logger = createLogger('crawler');
const COOKIES_FILE = './data/cookies.json';

export interface CookieValidationResult {
  isValid: boolean;
  reason?: string;
}

/**
 * XHS Client for browser automation
 */
export class XHSClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cookiesLoaded: boolean = false;
  private config = getConfig();

  /**
   * Initialize browser and load cookies
   */
  async init(): Promise<void> {
    logger.info('Initializing XHS client');

    try {
      this.browser = await chromium.launch({
        headless: true,
        args: [
          '--disable-blink-features=AutomationControlled',
          '--no-sandbox',
          '--disable-dev-shm-usage',
        ],
      });

      const cookies = await this.loadCookies();
      this.context = await this.browser.newContext({
        viewport: { width: 1280, height: 720 },
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        locale: 'zh-CN',
      });

      if (cookies.length > 0) {
        await this.context.addCookies(cookies);
        this.cookiesLoaded = true;
        logger.info('Cookies loaded', { count: cookies.length });
      } else {
        this.cookiesLoaded = false;
        logger.warn('No cookies loaded - authentication may fail');
      }

      this.page = await this.context.newPage();

      // Validate cookies by checking login status
      // Set SKIP_COOKIE_VALIDATION=true to skip this check
      const skipValidation = process.env.SKIP_COOKIE_VALIDATION === 'true';
      if (skipValidation) {
        logger.warn('Cookie validation skipped (SKIP_COOKIE_VALIDATION=true)');
      } else {
        const validation = await this.validateCookies();
        if (!validation.isValid) {
          if (this.config.riskControl.stopConditions.onCookieExpire) {
            logger.error('Cookie validation failed', validation.reason);
            await this.close();
            throw new Error(`Cookie validation failed: ${validation.reason}`);
          }
          logger.warn('Cookie validation failed but continuing', validation.reason);
        } else {
          logger.success('Cookie validation successful');
        }
      }
    } catch (error) {
      logger.error('Failed to initialize XHS client', String(error));
      await this.close();
      throw error;
    }
  }

  /**
   * Load cookies from file or environment variables
   */
  async loadCookies(): Promise<Cookie[]> {
    // Try file first
    if (existsSync(COOKIES_FILE)) {
      try {
        const cookies = JSON.parse(readFileSync(COOKIES_FILE, 'utf-8'));
        return cookies;
      } catch (error) {
        logger.error('Failed to load cookies from file', String(error));
      }
    }

    // Fallback to environment variables
    const a1 = process.env.XHS_A1 || '';
    const web_session = process.env.XHS_WEB_SESSION || '';
    const gid = process.env.XHS_GID || '';
    const webId = process.env.XHS_WEBID || '';

    if (!a1 || !web_session || !gid || !webId) {
      logger.warn('No cookies found in file or environment variables');
      return [];
    }

    logger.info('Loading cookies from environment variables');
    return [
      { name: 'a1', value: a1, domain: '.xiaohongshu.com', path: '/', sameSite: 'Lax' as const, expires: -1, httpOnly: false, secure: false },
      { name: 'web_session', value: web_session, domain: '.xiaohongshu.com', path: '/', sameSite: 'Lax' as const, expires: -1, httpOnly: false, secure: false },
      { name: 'gid', value: gid, domain: '.xiaohongshu.com', path: '/', sameSite: 'Lax' as const, expires: -1, httpOnly: false, secure: false },
      { name: 'webId', value: webId, domain: '.xiaohongshu.com', path: '/', sameSite: 'Lax' as const, expires: -1, httpOnly: false, secure: false },
    ];
  }

  /**
   * Validate cookies by checking login status
   */
  async validateCookies(): Promise<CookieValidationResult> {
    if (!this.page) {
      return { isValid: false, reason: 'Page not initialized' };
    }

    try {
      // Navigate to explore page
      await this.page.goto('https://www.xiaohongshu.com/explore', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await this.page.waitForTimeout(3000);

      // Check for login indicator - more comprehensive check
      const isLoggedIn = await this.page.evaluate(() => {
        // Look for login button (if not logged in)
        const loginBtn = document.querySelector('a[href*="login"]');
        if (loginBtn) return false;

        // Check for login redirect in URL
        if (window.location.href.includes('login')) return false;

        // Look for user avatar or other logged-in indicators
        const avatar = document.querySelector('.avatar, .user-avatar, [class*="avatar"], [class*="user-info"]');
        if (avatar) return true;

        // Check for side navigation (logged-in users have this)
        const sideNav = document.querySelector('[class*="side-nav"], [class*="sidebar"]');
        if (sideNav) return true;

        // Check if we can access search (requires login)
        const searchInput = document.querySelector('input[type="search"], input[placeholder*="搜索"], [class*="search-input"]');
        if (searchInput) return true;

        // Check for feed content (logged-in users see their feed)
        const feedContent = document.querySelector('[class*="feed"], [class*="note-item"], section.note-item');
        if (feedContent) return true;

        // Check for any user-specific elements
        const userElement = document.querySelector('[class*="user"], [class*="profile"], [class*="nickname"]');
        if (userElement) return true;

        // If we have cookies and page loaded without redirect, assume valid
        // This is a fallback for when DOM structure has changed
        return document.body.innerText.length > 1000;
      });

      if (!isLoggedIn) {
        return {
          isValid: false,
          reason: 'Login indicator not found - cookies may be expired',
        };
      }

      return { isValid: true };
    } catch (error) {
      return {
        isValid: false,
        reason: `Cookie validation error: ${String(error)}`,
      };
    }
  }

  /**
   * Get the current page instance
   */
  getPage(): Page {
    if (!this.page) {
      throw new Error('Page not initialized - call init() first');
    }
    return this.page;
  }

  /**
   * Check if cookies are loaded
   */
  hasCookies(): boolean {
    return this.cookiesLoaded;
  }

  /**
   * Close browser and cleanup
   */
  async close(): Promise<void> {
    logger.info('Closing XHS client');

    if (this.page) {
      await this.page.close();
      this.page = null;
    }
    if (this.context) {
      await this.context.close();
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }

    this.cookiesLoaded = false;
  }
}

export default XHSClient;
