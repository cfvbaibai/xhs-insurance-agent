/**
 * XHS Insurance Agent - Main Entry Point
 *
 * Orchestrates the complete lead discovery pipeline:
 * 1. Cookie Validation
 * 2. Rate Limit Check
 * 3. Search & Crawl (with risk control)
 * 4. Classification & Notification
 * 5. Cleanup & Sleep
 *
 * Supports two modes:
 * - Single run (--once): Execute pipeline once and exit
 * - Scheduled (--scheduled): Run continuously with cron scheduling
 *
 * From RELEASE-PLAN.md section 7.4
 */

import 'dotenv/config';
import { XHSClient } from './crawler/index.js';
import { searchPosts, fetchComments, RateLimiter } from './crawler/index.js';
import { runPipeline } from './pipeline/index.js';
import { sendLeadNotifications, LeadNotificationData } from './notifier/index.js';
import { getDatabase } from './storage/database.js';
import { getConfig } from './config/index.js';
import { getPrompts } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { Scheduler, createDefaultScheduler, createLeadDiscoveryJob } from './scheduler/jobs.js';
import type { RawPost, Lead, Post, Comment } from './storage/models.js';

const logger = createLogger('system');

/**
 * Application modes
 */
export enum RunMode {
  ONCE = 'once',
  SCHEDULED = 'scheduled',
}

/**
 * Parsed CLI arguments
 */
interface CliArgs {
  mode: RunMode;
  configPath?: string;
  logLevel?: string;
}

/**
 * Main Application class
 */
class Application {
  private config = getConfig();
  private prompts = getPrompts();
  private db = getDatabase(this.config.storage.database.path);
  private client: XHSClient | null = null;
  private rateLimiter: RateLimiter | null = null;
  private scheduler: Scheduler | null = null;
  private isShuttingDown = false;

  /**
   * Parse CLI arguments
   */
  private parseArgs(): CliArgs {
    const args = process.argv.slice(2);

    let mode = RunMode.ONCE;
    let configPath: string | undefined;
    let logLevel: string | undefined;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];

      switch (arg) {
        case '--once':
          mode = RunMode.ONCE;
          break;
        case '--scheduled':
          mode = RunMode.SCHEDULED;
          break;
        case '--config':
          configPath = args[++i];
          break;
        case '--log-level':
          logLevel = args[++i];
          break;
        case '--help':
        case '-h':
          this.printHelp();
          process.exit(0);
          break;
        default:
          logger.warn('system', `Unknown argument: ${arg}`);
          break;
      }
    }

    return { mode, configPath, logLevel };
  }

  /**
   * Print help message
   */
  private printHelp(): void {
    console.log(`
XHS Insurance Agent - Lead Discovery for Insurance Agents

Usage:
  npm start          -- Run once (default)
  npm run start:scheduled -- Run with scheduler

Options:
  --once             Run pipeline once and exit
  --scheduled        Run continuously with cron scheduling
  --config <path>    Path to custom config file
  --log-level <lvl>  Override log level (debug, info, warn, error)
  --help, -h         Show this help message

Examples:
  npm start                     # Run once
  npm run start:scheduled       # Run scheduled every 2 hours
  tsx src/index.ts --once       # Single run
  tsx src/index.ts --scheduled  # Scheduled mode
`);
  }

  /**
   * Initialize application modules
   */
  private async initialize(): Promise<void> {
    logger.info('system', 'Initializing XHS Insurance Agent');

    try {
      // Initialize XHS client
      logger.info('system', 'Initializing XHS client');
      this.client = new XHSClient();
      await this.client.init();

      // Initialize rate limiter
      logger.info('system', 'Initializing rate limiter');
      this.rateLimiter = new RateLimiter();

      logger.success('system', 'Application initialized successfully');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('system', 'Failed to initialize application', errorMessage);
      throw error;
    }
  }

  /**
   * Cleanup resources before shutdown
   */
  private async cleanup(): Promise<void> {
    logger.info('system', 'Cleaning up resources');

    if (this.scheduler) {
      this.scheduler.stopAll();
    }

    if (this.client) {
      await this.client.close();
    }

    if (this.rateLimiter) {
      this.rateLimiter.close();
    }

    this.db.close();

    logger.info('system', 'Cleanup completed');
  }

  /**
   * Run the complete lead discovery pipeline
   * From RELEASE-PLAN.md section 7.4
   */
  async runLeadDiscovery(): Promise<number> {
    const startTime = Date.now();
    let leadsDiscovered = 0;

    logger.info('system', 'Starting lead discovery pipeline');

    try {
      // Step 1: Cookie Validation (already done in initialization)
      // But we should double-check before each run
      // Skip if SKIP_COOKIE_VALIDATION=true
      const skipValidation = process.env.SKIP_COOKIE_VALIDATION === 'true';
      if (!skipValidation && this.client) {
        const validation = await this.client.validateCookies();
        if (!validation.isValid) {
          logger.error('system', 'Cookie validation failed', String(validation.reason));
          if (this.config.riskControl.stopConditions.onCookieExpire) {
            logger.error('system', 'Stopping pipeline due to cookie expiry');
            return 0;
          }
        }
      } else if (skipValidation) {
        logger.warn('system', 'Skipping cookie validation in pipeline');
      }

      // Step 2: Rate Limit Check
      logger.info('system', 'Checking rate limits');
      const rateCheck = await this.rateLimiter!.checkRateLimit();

      if (!rateCheck.allowed) {
        logger.warn('system', 'Rate limit check failed', { reason: rateCheck.reason });
        logger.info('system', 'Skipping this run, will retry on next schedule');
        return 0;
      }

      // Step 3: Search & Crawl (with risk control)
      logger.info('system', 'Starting search and crawl phase');
      const allPosts: RawPost[] = [];
      const keywords = this.config.crawler.keywords;
      const commentRange = this.config.crawler.commentRange;

      for (let i = 0; i < keywords.length; i++) {
        const keyword = keywords[i];

        // Check rate limit before each search
        const searchRateCheck = await this.rateLimiter!.checkRateLimit();
        if (!searchRateCheck.allowed) {
          logger.warn('system', 'Rate limit reached during search', { reason: searchRateCheck.reason });
          break;
        }

        // Check session limit
        const status = this.rateLimiter!.getStatus();
        if (status.sessionSearches >= this.config.riskControl.limits.maxSearchesPerSession) {
          logger.info('system', 'Session limit reached, stopping search phase');
          break;
        }

        logger.info('system', `Searching keyword ${i + 1}/${keywords.length}: ${keyword}`);

        try {
          const page = this.client!.getPage();
          const posts = await searchPosts(page, {
            keyword,
            maxResults: this.config.crawler.searchResultsLimit,
            minComments: commentRange.min,
            maxComments: commentRange.max,
          });

          allPosts.push(...posts);
          this.rateLimiter!.recordSearch();

          logger.info('system', `Found ${posts.length} posts for keyword: ${keyword}`);

          // Apply delay between searches (except for last keyword)
          if (i < keywords.length - 1) {
            await this.rateLimiter!.applyDelay(page);
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          logger.error('system', `Failed to search keyword: ${keyword}`, errorMessage, { keyword });

          // Check for consecutive errors
          if (this.config.riskControl.stopConditions.onConsecutiveErrors > 0) {
            // Simple error tracking would go here
            // For now, just continue
          }
        }
      }

      logger.info('system', `Total posts found: ${allPosts.length}`);

      if (allPosts.length === 0) {
        logger.info('system', 'No posts found, skipping pipeline');
        return 0;
      }

      // Step 4: Classification & Pipeline
      logger.info('system', 'Running classification pipeline');

      // Create comment fetcher adapter
      const commentFetcher = {
        fetchComments: async (postId: string, postTitle: string) => {
          const page = this.client!.getPage();
          const comments = await fetchComments(page, {
            noteId: postId,
            postTitle,
            maxComments: this.config.classification.comment.maxCommentsPerPost,
          });
          return comments;
        },
      };

      // Create storage adapter
      const storage = {
        postExists: async (postId: string) => {
          return this.db.getPost(postId) !== null;
        },
        savePost: async (post: Post) => {
          this.db.savePost(post);
        },
        saveComment: async (comment: Comment) => {
          this.db.saveComment(comment);
        },
        saveLead: async (lead: Lead) => {
          this.db.saveLead(lead);
        },
      };

      // Run pipeline
      const pipelineResult = await runPipeline(allPosts, {
        commentFetcher,
        storage,
      });

      leadsDiscovered = pipelineResult.leads.length;
      logger.info('system', `Pipeline completed: ${leadsDiscovered} leads discovered`, {
        stats: pipelineResult.stats,
      });

      // Step 5: Notification
      if (leadsDiscovered > 0) {
        logger.info('system', 'Sending notifications for discovered leads');

        // Prepare lead notification data
        const leadNotifications: LeadNotificationData[] = [];

        for (const lead of pipelineResult.leads) {
          const details = this.db.getLeadDetails(lead.id);
          if (details.lead) {
            leadNotifications.push({
              lead: details.lead,
              post: details.post,
              comments: details.comments,
            });
          }
        }

        const notificationResult = await sendLeadNotifications(leadNotifications);

        logger.info('system', 'Notifications sent', {
          total: notificationResult.total,
          sent: notificationResult.sent,
          failed: notificationResult.failed,
          skipped: notificationResult.skipped,
        });
      }

      const duration = Date.now() - startTime;
      logger.success('system', 'Lead discovery pipeline completed', {
        durationMs: duration,
        leadsDiscovered,
        postsProcessed: pipelineResult.stats.postsProcessed,
        commentsClassified: pipelineResult.stats.commentsClassified,
      });

      return leadsDiscovered;
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('system', 'Lead discovery pipeline failed', errorMessage, {
        duration_ms: duration,
      });
      throw error;
    }
  }

  /**
   * Run in single-run mode
   */
  async runOnce(): Promise<void> {
    logger.info('system', 'Running in single-run mode');

    try {
      await this.initialize();
      const leadsDiscovered = await this.runLeadDiscovery();

      logger.info('system', `Run completed: ${leadsDiscovered} leads discovered`);
    } catch (error) {
      logger.error('system', 'Single run failed', String(error));
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  /**
   * Run in scheduled mode
   */
  async runScheduled(): Promise<void> {
    logger.info('system', 'Running in scheduled mode', {
      schedule: this.config.scheduler.schedule,
      description: this.config.scheduler.scheduleDescription,
      timezone: this.config.scheduler.timezone,
    });

    try {
      await this.initialize();

      // Create scheduler
      this.scheduler = createDefaultScheduler();

      // Create lead discovery job
      const jobFn = createLeadDiscoveryJob(this.client!, () => this.runLeadDiscovery());

      // Schedule the job
      this.scheduler.scheduleJob(
        'lead-discovery',
        this.config.scheduler.schedule,
        jobFn
      );

      // Start all jobs
      this.scheduler.startAll();

      logger.success('system', 'Scheduler started successfully');
      logger.info('system', 'Press Ctrl+C to stop');

      // Keep process alive
      await new Promise<void>((resolve) => {
        process.on('SIGINT', async () => {
          logger.info('system', 'Received shutdown signal');
          this.isShuttingDown = true;
          await this.cleanup();
          resolve();
        });
      });
    } catch (error) {
      logger.error('system', 'Scheduled run failed', String(error));
      await this.cleanup();
      throw error;
    }
  }

  /**
   * Run the application
   */
  async run(): Promise<void> {
    const args = this.parseArgs();

    // Override log level if specified
    if (args.logLevel) {
      const { getGlobalLogger } = await import('./utils/logger.js');
      getGlobalLogger().setLevel(args.logLevel as any);
    }

    switch (args.mode) {
      case RunMode.ONCE:
        await this.runOnce();
        break;
      case RunMode.SCHEDULED:
        await this.runScheduled();
        break;
      default:
        await this.runOnce();
    }
  }
}

/**
 * Main entry point
 */
async function main(): Promise<void> {
  const app = new Application();

  try {
    await app.run();
    process.exit(0);
  } catch (error) {
    logger.error('system', 'Application failed', String(error));
    process.exit(1);
  }
}

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}

export { Application, main };
export default Application;
