/**
 * Rate Limiter for XHS Crawler
 *
 * Implements safe crawling with configurable rate limits to avoid detection:
 * - Min 8-15s delay between searches (random)
 * - 60-120s break every 5-8 searches
 * - Max 15 searches per session
 * - Max 20 searches per hour
 * - State persistence via SQLite
 * - Human-like scroll simulation
 */

import { Page } from 'playwright';
import { getConfig } from '../config/index.js';
import { getDatabase } from '../storage/database.js';
import { SystemStateKeys, RiskControlConfig } from '../storage/models.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('crawler');

export interface RateLimitCheck {
  allowed: boolean;
  waitTime?: number; // milliseconds to wait
  reason?: string;
}

export interface RateLimitStatus {
  hourlySearches: number;
  sessionSearches: number;
  maxHourly: number;
  maxSession: number;
  hourlyResetAt: Date;
}

/**
 * Rate Limiter class
 */
export class RateLimiter {
  private config: RiskControlConfig;
  private db: ReturnType<typeof getDatabase>;
  private sessionSearches: number = 0;
  private longBreakCounter: number = 0;
  private longBreakAfter: number;

  constructor() {
    const fullConfig = getConfig();
    this.config = fullConfig.riskControl;
    this.db = getDatabase(fullConfig.storage.database.path);

    // Randomize long break interval
    this.longBreakAfter = this.randomInt(
      this.config.longBreak.afterEveryMin,
      this.config.longBreak.afterEveryMax
    );

    logger.info('Rate limiter initialized', {
      longBreakAfter: this.longBreakAfter,
      maxPerSession: this.config.limits.maxSearchesPerSession,
      maxPerHour: this.config.limits.maxSearchesPerHour,
    });
  }

  /**
   * Generate random integer between min and max (inclusive)
   */
  private randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  /**
   * Generate random delay between min and max (in milliseconds)
   */
  private randomDelay(minMs: number, maxMs: number): number {
    return this.randomInt(minMs, maxMs);
  }

  /**
   * Format duration for display
   */
  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}m ${remainingSeconds}s`;
  }

  /**
   * Get next hour reset time
   */
  private getNextHourReset(): Date {
    const now = new Date();
    now.setHours(now.getHours() + 1, 0, 0, 0);
    return now;
  }

  /**
   * Check if hourly counter needs reset
   */
  private checkHourlyReset(): void {
    const resetTimestamp = this.db.getSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT_TIMESTAMP);
    if (!resetTimestamp) {
      // First run - initialize
      this.db.setSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT_TIMESTAMP, this.getNextHourReset().toISOString());
      this.db.setSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT, '0');
      return;
    }

    const resetTime = new Date(resetTimestamp);
    if (resetTime <= new Date()) {
      // Hour has passed - reset counter
      this.db.setSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT, '0');
      this.db.setSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT_TIMESTAMP, this.getNextHourReset().toISOString());
      logger.info('Hourly search counter reset');
    }
  }

  /**
   * Load hourly search count from database
   */
  private getHourlySearches(): number {
    this.checkHourlyReset();
    const count = this.db.getSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT);
    return count ? parseInt(count, 10) : 0;
  }

  /**
   * Get current rate limit status
   */
  getStatus(): RateLimitStatus {
    const hourlySearches = this.getHourlySearches();
    const resetTimestamp = this.db.getSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT_TIMESTAMP);

    return {
      hourlySearches,
      sessionSearches: this.sessionSearches,
      maxHourly: this.config.limits.maxSearchesPerHour,
      maxSession: this.config.limits.maxSearchesPerSession,
      hourlyResetAt: resetTimestamp ? new Date(resetTimestamp) : this.getNextHourReset(),
    };
  }

  /**
   * Check if a search is allowed based on rate limits
   */
  async checkRateLimit(): Promise<RateLimitCheck> {
    const hourlySearches = this.getHourlySearches();

    // Check hourly limit
    if (hourlySearches >= this.config.limits.maxSearchesPerHour) {
      const resetTimestamp = this.db.getSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT_TIMESTAMP);
      const resetTime = resetTimestamp ? new Date(resetTimestamp) : this.getNextHourReset();
      const waitTime = resetTime.getTime() - Date.now();

      logger.warn('Hourly rate limit reached', {
        hourly: hourlySearches,
        max: this.config.limits.maxSearchesPerHour,
        resetAt: resetTime.toISOString(),
      });

      return {
        allowed: false,
        waitTime,
        reason: `Hourly limit reached (${this.config.limits.maxSearchesPerHour}/hour). Reset at ${resetTime.toLocaleTimeString()}`,
      };
    }

    // Check session limit
    if (this.sessionSearches >= this.config.limits.maxSearchesPerSession) {
      return {
        allowed: false,
        reason: `Session limit reached (${this.config.limits.maxSearchesPerSession}/session)`,
      };
    }

    return { allowed: true };
  }

  /**
   * Record a search operation
   */
  recordSearch(): void {
    // Update hourly counter
    const hourlySearches = this.getHourlySearches();
    this.db.setSystemState(SystemStateKeys.HOURLY_SEARCH_COUNT, String(hourlySearches + 1));

    // Update session counter
    this.sessionSearches++;

    // Update last search time
    this.db.setSystemState(SystemStateKeys.LAST_CRAWL_TIME, new Date().toISOString());

    logger.debug('Search recorded', {
      hourly: hourlySearches + 1,
      session: this.sessionSearches,
    });
  }

  /**
   * Simulate human-like scrolling behavior
   */
  async simulateHumanScrolling(page: Page): Promise<void> {
    if (!this.config.humanLikeBehavior.enabled || !this.config.humanLikeBehavior.scrollSimulation) {
      return;
    }

    try {
      const scrollTimes = 1 + this.randomInt(0, 1);
      for (let i = 0; i < scrollTimes; i++) {
        const scrollAmount = 100 + this.randomInt(0, 300);
        await page.evaluate((amount) => {
          window.scrollBy(0, amount);
        }, scrollAmount);
        await page.waitForTimeout(300 + this.randomInt(0, 500));
      }
    } catch (error) {
      logger.error('Failed to simulate scrolling', String(error));
    }
  }

  /**
   * Apply delay before next search
   * Returns true if should continue, false if should stop
   */
  async applyDelay(page: Page): Promise<{ shouldContinue: boolean; wasLongBreak: boolean }> {
    this.longBreakCounter++;

    // Check if we need a long break
    if (this.longBreakCounter >= this.longBreakAfter) {
      // Long break
      const delay = this.randomDelay(
        this.config.longBreak.durationMs,
        this.config.longBreak.maxDurationMs
      );

      logger.info(`Taking long break (human-like pause): ${this.formatDuration(delay)}`);

      // Wait for the break duration
      await new Promise((resolve) => setTimeout(resolve, delay));

      // Reset counter and randomize next break interval
      this.longBreakCounter = 0;
      this.longBreakAfter = this.randomInt(
        this.config.longBreak.afterEveryMin,
        this.config.longBreak.afterEveryMax
      );

      return { shouldContinue: true, wasLongBreak: true };
    }

    // Normal delay
    const delay = this.randomDelay(
      this.config.delayBetweenSearches.minMs,
      this.config.delayBetweenSearches.maxMs
    );

    logger.info(`Waiting ${this.formatDuration(delay)}...`);
    await new Promise((resolve) => setTimeout(resolve, delay));

    return { shouldContinue: true, wasLongBreak: false };
  }

  /**
   * Reset session counter (for new runs)
   */
  resetSession(): void {
    this.sessionSearches = 0;
    this.longBreakCounter = 0;
    logger.info('Session counter reset');
  }

  /**
   * Cleanup
   */
  close(): void {
    // Database is managed by singleton, no need to close here
    logger.info('Rate limiter closed');
  }
}

export default RateLimiter;
