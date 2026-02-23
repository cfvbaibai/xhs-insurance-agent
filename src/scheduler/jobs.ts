/**
 * Cron-based Job Scheduler for XHS Insurance Agent
 *
 * Implements scheduled lead discovery with:
 * - Cron-based scheduling using node-cron
 * - Skip if previous run still in progress
 * - Retry on failure with configurable delay
 * - Graceful start/stop
 *
 * From RELEASE-PLAN.md section 7.4
 */

import { schedule, ScheduledTask } from 'node-cron';
import { getConfig } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import type { XHSClient } from '../crawler/index.js';

const logger = createLogger('scheduler');

/**
 * Job status tracking
 */
export interface JobStatus {
  isRunning: boolean;
  lastRun?: Date;
  lastSuccess?: Date;
  lastFailure?: Date;
  consecutiveFailures: number;
  nextRun?: Date;
}

/**
 * Job result
 */
export interface JobResult {
  success: boolean;
  startTime: Date;
  endTime: Date;
  durationMs: number;
  leadsDiscovered?: number;
  error?: string;
}

/**
 * Job function type
 */
export type JobFunction = () => Promise<JobResult>;

/**
 * Scheduler class for managing cron jobs
 */
export class Scheduler {
  private config = getConfig();
  private jobs: Map<string, ScheduledTask> = new Map();
  private jobStatus: Map<string, JobStatus> = new Map();
  private runningJobs: Set<string> = new Set();

  /**
   * Schedule a job
   */
  scheduleJob(name: string, schedule: string, jobFn: JobFunction): ScheduledTask {
    logger.info('scheduler', `Scheduling job: ${name}`, {
      schedule,
      description: this.config.scheduler.scheduleDescription,
      timezone: this.config.scheduler.timezone,
    });

    // Initialize job status
    this.jobStatus.set(name, {
      isRunning: false,
      consecutiveFailures: 0,
    });

    // Create scheduled task
    const task = this.createTask(name, schedule, jobFn);
    this.jobs.set(name, task);

    logger.success('scheduler', `Job scheduled: ${name}`);
    return task;
  }

  /**
   * Create a cron task with wrapper logic
   */
  private createTask(name: string, cronSchedule: string, jobFn: JobFunction): ScheduledTask {
    const task = schedule(cronSchedule, async () => {
      await this.executeJob(name, jobFn);
    }, {
      timezone: this.config.scheduler.timezone,
    });

    return task;
  }

  /**
   * Execute a job with skip-if-running and retry logic
   */
  private async executeJob(name: string, jobFn: JobFunction): Promise<void> {
    const status = this.jobStatus.get(name);
    if (!status) return;

    // Skip if already running (if configured)
    if (this.config.scheduler.skipIfRunning && this.runningJobs.has(name)) {
      logger.warn('scheduler', `Job ${name} is already running, skipping this execution`);
      return;
    }

    const startTime = new Date();
    status.lastRun = startTime;
    this.runningJobs.add(name);
    status.isRunning = true;

    logger.info('scheduler', `Starting job: ${name}`);

    try {
      // Execute with retry logic
      const result = await this.executeWithRetry(name, jobFn);

      if (result.success) {
        status.lastSuccess = result.endTime;
        status.consecutiveFailures = 0;

        logger.success('scheduler', `Job completed: ${name}`, {
          durationMs: result.durationMs,
          leadsDiscovered: result.leadsDiscovered || 0,
        });
      } else {
        status.lastFailure = result.endTime;
        status.consecutiveFailures++;

        logger.error('scheduler', `Job failed: ${name}`, result.error, {
          consecutiveFailures: status.consecutiveFailures,
        });
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      status.lastFailure = new Date();
      status.consecutiveFailures++;

      logger.error('scheduler', `Job error: ${name}`, errorMessage, {
        consecutiveFailures: status.consecutiveFailures,
      });
    } finally {
      this.runningJobs.delete(name);
      status.isRunning = false;
    }
  }

  /**
   * Execute job with retry logic
   */
  private async executeWithRetry(name: string, jobFn: JobFunction): Promise<JobResult> {
    const retryConfig = this.config.scheduler.retryOnFailure;
    let lastError: string | undefined;

    for (let attempt = 0; attempt <= retryConfig.maxRetries; attempt++) {
      try {
        const result = await jobFn();

        if (result.success || attempt === retryConfig.maxRetries) {
          return result;
        }

        lastError = result.error;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      // Wait before retry (if not last attempt)
      if (attempt < retryConfig.maxRetries) {
        logger.info('scheduler', `Retrying job ${name} in ${retryConfig.delayMs}ms...`, {
          attempt: attempt + 1,
          maxRetries: retryConfig.maxRetries,
        });

        await new Promise((resolve) => setTimeout(resolve, retryConfig.delayMs));
      }
    }

    return {
      success: false,
      startTime: new Date(),
      endTime: new Date(),
      durationMs: 0,
      error: lastError || 'Job failed after retries',
    };
  }

  /**
   * Start a scheduled job
   */
  start(name: string): void {
    const task = this.jobs.get(name);
    if (!task) {
      logger.warn('scheduler', `Job not found: ${name}`);
      return;
    }

    if (task.getStatus() === 'scheduled') {
      logger.info('scheduler', `Job already started: ${name}`);
      return;
    }

    task.start();
    logger.info('scheduler', `Job started: ${name}`);
  }

  /**
   * Stop a scheduled job
   */
  stop(name: string): void {
    const task = this.jobs.get(name);
    if (!task) {
      logger.warn('scheduler', `Job not found: ${name}`);
      return;
    }

    task.stop();
    logger.info('scheduler', `Job stopped: ${name}`);
  }

  /**
   * Start all scheduled jobs
   */
  startAll(): void {
    logger.info('scheduler', 'Starting all scheduled jobs');

    for (const [name] of this.jobs) {
      this.start(name);
    }
  }

  /**
   * Stop all scheduled jobs
   */
  stopAll(): void {
    logger.info('scheduler', 'Stopping all scheduled jobs');

    for (const [name] of this.jobs) {
      this.stop(name);
    }
  }

  /**
   * Get job status
   */
  getStatus(name: string): JobStatus | undefined {
    return this.jobStatus.get(name);
  }

  /**
   * Get all job statuses
   */
  getAllStatuses(): Map<string, JobStatus> {
    return new Map(this.jobStatus);
  }

  /**
   * Check if a job is currently running
   */
  isJobRunning(name: string): boolean {
    return this.runningJobs.has(name);
  }

  /**
   * Get number of running jobs
   */
  getRunningJobCount(): number {
    return this.runningJobs.size;
  }
}

/**
 * Create default lead discovery job function
 */
export function createLeadDiscoveryJob(
  client: XHSClient,
  runLeadDiscovery: () => Promise<number>
): JobFunction {
  return async () => {
    const startTime = new Date();

    try {
      // Validate cookies before running
      const validation = await client.validateCookies();
      if (!validation.isValid) {
        return {
          success: false,
          startTime,
          endTime: new Date(),
          durationMs: Date.now() - startTime.getTime(),
          error: validation.reason || 'Cookie validation failed',
        };
      }

      // Run the lead discovery pipeline
      const leadsDiscovered = await runLeadDiscovery();

      return {
        success: true,
        startTime,
        endTime: new Date(),
        durationMs: Date.now() - startTime.getTime(),
        leadsDiscovered,
      };
    } catch (error) {
      return {
        success: false,
        startTime,
        endTime: new Date(),
        durationMs: Date.now() - startTime.getTime(),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };
}

/**
 * Create and configure the default scheduler
 */
export function createDefaultScheduler(): Scheduler {
  const scheduler = new Scheduler();
  logger.info('scheduler', 'Default scheduler created');
  return scheduler;
}

export default Scheduler;
