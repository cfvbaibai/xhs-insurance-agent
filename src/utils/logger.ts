/**
 * AI-Oriented Structured Logger for XHS Insurance Agent
 * From RELEASE-PLAN.md section 8.0
 */

import { existsSync, appendFileSync, mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogComponent = 'crawler' | 'classifier' | 'notifier' | 'scheduler' | 'system' | 'database' | 'config' | 'pipeline';

export type LogResult = 'success' | 'failure' | 'partial';

/**
 * AI-optimized log entry interface
 */
export interface AILogEntry {
  timestamp: string;
  level: LogLevel;
  component: LogComponent;
  action: string;
  result?: LogResult;
  duration_ms?: number;
  input?: object;
  output?: object;
  error?: string;
  metadata?: object;
  trace_id: string;
}

export interface LoggerConfig {
  level: LogLevel;
  format: 'json' | 'text';
  output: {
    console: boolean;
    file?: {
      enabled: boolean;
      path: string;
      rotationDays: number;
    };
  };
}

/**
 * Component-scoped logger
 */
export class ComponentLogger {
  private component: LogComponent;
  private parentLogger: Logger;

  constructor(component: LogComponent, parent: Logger) {
    this.component = component;
    this.parentLogger = parent;
  }

  debug(actionOrComponent: string, actionOrMetadata?: string | object, metadata?: object): void {
    // Handle backward compatibility: logger.debug(component, action, metadata)
    if (typeof actionOrMetadata === 'string') {
      this.parentLogger.internalLog({
        level: 'debug',
        component: actionOrComponent as LogComponent,
        action: actionOrMetadata,
        metadata
      });
    } else {
      this.parentLogger.internalLog({
        level: 'debug',
        component: this.component,
        action: actionOrComponent,
        metadata: actionOrMetadata
      });
    }
  }

  info(actionOrComponent: string, actionOrMetadata?: string | object, metadata?: object): void {
    // Handle backward compatibility: logger.info(component, action, metadata)
    if (typeof actionOrMetadata === 'string') {
      this.parentLogger.internalLog({
        level: 'info',
        component: actionOrComponent as LogComponent,
        action: actionOrMetadata,
        metadata
      });
    } else {
      this.parentLogger.internalLog({
        level: 'info',
        component: this.component,
        action: actionOrComponent,
        metadata: actionOrMetadata
      });
    }
  }

  warn(actionOrComponent: string, actionOrMetadata?: string | object, metadata?: object): void {
    // Handle backward compatibility: logger.warn(component, action, metadata)
    if (typeof actionOrMetadata === 'string') {
      this.parentLogger.internalLog({
        level: 'warn',
        component: actionOrComponent as LogComponent,
        action: actionOrMetadata,
        metadata
      });
    } else {
      this.parentLogger.internalLog({
        level: 'warn',
        component: this.component,
        action: actionOrComponent,
        metadata: actionOrMetadata
      });
    }
  }

  error(componentOrAction: string, actionOrError?: string | Error | object, errorOrMetadata?: string | Error | object, metadata?: object): void {
    // Handle 4 args: logger.error(component, action, error, metadata)
    if (typeof actionOrError === 'string' && (typeof errorOrMetadata === 'string' || errorOrMetadata instanceof Error)) {
      const errorMessage = errorOrMetadata instanceof Error ? errorOrMetadata.message : errorOrMetadata;
      this.parentLogger.internalLog({
        level: 'error',
        component: componentOrAction as LogComponent,
        action: actionOrError,
        error: errorMessage as string,
        metadata,
        result: 'failure'
      });
      return;
    }
    // Handle 3 args: logger.error(component, error, metadata)
    if (typeof actionOrError === 'string' || actionOrError instanceof Error) {
      const errorMessage = actionOrError instanceof Error ? actionOrError.message : actionOrError;
      this.parentLogger.internalLog({
        level: 'error',
        component: componentOrAction as LogComponent,
        action: '',
        error: errorMessage as string,
        metadata: errorOrMetadata as object,
        result: 'failure'
      });
      return;
    }
    // Handle 2 args: logger.error(action, metadata)
    this.parentLogger.internalLog({
      level: 'error',
      component: this.component,
      action: componentOrAction,
      error: undefined,
      metadata: actionOrError as object,
      result: 'failure'
    });
  }

  success(actionOrComponent: string, actionOrMetadata?: string | object, metadata?: object): void {
    // Handle backward compatibility: logger.success(component, action, metadata)
    if (typeof actionOrMetadata === 'string') {
      this.parentLogger.internalLog({
        level: 'info',
        component: actionOrComponent as LogComponent,
        action: actionOrMetadata,
        metadata,
        result: 'success'
      });
    } else {
      this.parentLogger.internalLog({
        level: 'info',
        component: this.component,
        action: actionOrComponent,
        metadata: actionOrMetadata,
        result: 'success'
      });
    }
  }

  withDuration<T>(
    componentOrAction: string,
    actionOrFn?: string | (() => Promise<T>),
    fnOrMetadata?: (() => Promise<T>) | object,
    metadata?: object
  ): Promise<T> {
    // Handle 4 args: logger.withDuration(component, action, fn, metadata)
    if (typeof actionOrFn === 'string' && typeof fnOrMetadata === 'function') {
      return this.parentLogger.durationLog(componentOrAction as LogComponent, actionOrFn, fnOrMetadata as () => Promise<T>, metadata);
    }
    // Handle 3 args: logger.withDuration(action, fn, metadata)
    if (typeof actionOrFn === 'function') {
      return this.parentLogger.durationLog(this.component, componentOrAction, actionOrFn, fnOrMetadata as object);
    }
    throw new Error('Invalid withDuration arguments');
  }

  /**
   * 3-argument version of withDuration for backward compatibility
   * logger.withDuration(component, action, fn)
   */
  withDuration3<T>(
    component: LogComponent,
    action: string,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.parentLogger.durationLog(component, action, fn, undefined);
  }

  /**
   * 4-argument version of withDuration for backward compatibility
   * logger.withDuration(component, action, fn, metadata)
   */
  withDuration4<T>(
    component: LogComponent,
    action: string,
    fn: () => Promise<T>,
    metadata?: object
  ): Promise<T> {
    return this.parentLogger.durationLog(component, action, fn, metadata);
  }
}

/**
 * Main Logger class
 */
class Logger {
  private config: LoggerConfig;
  private currentLogFile: string | null = null;
  private logDate: string | null = null;
  private traceIdCounter = 0;

  constructor(config?: Partial<LoggerConfig>) {
    this.config = {
      level: config?.level || 'info',
      format: config?.format || 'json',
      output: {
        console: config?.output?.console ?? true,
        file: config?.output?.file,
      },
    };

    // Initialize file logging if configured
    if (this.config.output.file?.enabled) {
      this.initFileLogging();
    }
  }

  private generateTraceId(): string {
    return `${Date.now().toString(36)}-${(++this.traceIdCounter).toString(36)}`;
  }

  private shouldLog(level: LogLevel): boolean {
    const levels: LogLevel[] = ['debug', 'info', 'warn', 'error'];
    return levels.indexOf(level) >= levels.indexOf(this.config.level);
  }

  private initFileLogging(): void {
    if (!this.config.output.file?.enabled) return;

    const logDir = this.config.output.file.path;
    if (!existsSync(logDir)) {
      mkdirSync(logDir, { recursive: true });
    }
  }

  private getLogFilePath(): string {
    if (!this.config.output.file?.enabled) {
      throw new Error('File logging is not enabled');
    }

    const today = new Date().toISOString().split('T')[0];
    if (this.logDate !== today) {
      this.logDate = today;
      this.currentLogFile = join(this.config.output.file.path, `app-${today}.log`);
    }

    return this.currentLogFile!;
  }

  private rotateOldLogs(): void {
    if (!this.config.output.file?.enabled) return;

    const logDir = this.config.output.file.path;
    const retentionDays = this.config.output.file.rotationDays;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    // Clean up old log files
    // This is a simplified implementation - in production, use a proper log rotation library
  }

  private formatAsJSON(entry: AILogEntry): string {
    return JSON.stringify(entry);
  }

  private formatAsText(entry: AILogEntry): string {
    const { timestamp, level, component, action, result, duration_ms, error } = entry;
    const resultStr = result ? ` [${result.toUpperCase()}]` : '';
    const durationStr = duration_ms ? ` (${duration_ms}ms)` : '';
    const errorStr = error ? ` - ${error}` : '';
    return `[${timestamp}] ${level.toUpperCase()} [${component}] ${action}${resultStr}${durationStr}${errorStr}`;
  }

  private writeToFile(message: string): void {
    if (!this.config.output.file?.enabled) return;

    try {
      const filePath = this.getLogFilePath();
      const dir = dirname(filePath);

      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }

      appendFileSync(filePath, message + '\n', 'utf-8');
    } catch (error) {
      console.error('Failed to write to log file:', error);
    }
  }

  // Internal log method - accessible to ComponentLogger
  internalLog(entry: Partial<AILogEntry> & { component: LogComponent; action: string }): void {
    const level = entry.level || 'info';

    if (!this.shouldLog(level)) {
      return;
    }

    const fullEntry: AILogEntry = {
      timestamp: new Date().toISOString(),
      trace_id: this.generateTraceId(),
      level,
      component: entry.component,
      action: entry.action,
      result: entry.result,
      duration_ms: entry.duration_ms,
      input: entry.input,
      output: entry.output,
      error: entry.error,
      metadata: entry.metadata,
    };

    // Format message based on configured format
    const message = this.config.format === 'json'
      ? this.formatAsJSON(fullEntry)
      : this.formatAsText(fullEntry);

    // Output to console
    if (this.config.output.console) {
      switch (level) {
        case 'debug':
          console.debug(message);
          break;
        case 'info':
          console.info(message);
          break;
        case 'warn':
          console.warn(message);
          break;
        case 'error':
          console.error(message);
          break;
      }
    }

    // Write to file
    this.writeToFile(message);

    // Log metadata separately in debug mode
    if (fullEntry.metadata && this.config.level === 'debug' && this.config.output.console) {
      console.debug('  Metadata:', JSON.stringify(fullEntry.metadata, null, 2));
    }
  }

  /**
   * Public log method - routes to internal log
   */
  log(entry: Partial<AILogEntry> & { component: LogComponent; action: string }): void {
    this.internalLog(entry);
  }

  /**
   * Log with duration tracking
   */
  async durationLog<T>(
    component: LogComponent,
    action: string,
    fn: () => Promise<T>,
    metadata?: object
  ): Promise<T> {
    const startTime = Date.now();
    const traceId = this.generateTraceId();

    try {
      const result = await fn();
      const duration = Date.now() - startTime;

      this.internalLog({
        level: 'info',
        component,
        action,
        result: 'success',
        duration_ms: duration,
        metadata,
        trace_id: traceId,
      });

      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);

      this.internalLog({
        level: 'error',
        component,
        action,
        result: 'failure',
        duration_ms: duration,
        error: errorMessage,
        metadata,
        trace_id: traceId,
      });

      throw error;
    }
  }

  /**
   * Create a component-scoped logger
   */
  createLogger(component: LogComponent): ComponentLogger {
    return new ComponentLogger(component, this);
  }

  /**
   * Set log level
   */
  setLevel(level: LogLevel): void {
    this.config.level = level;
  }

  /**
   * Set log format
   */
  setFormat(format: 'json' | 'text'): void {
    this.config.format = format;
  }

  /**
   * Close logger and cleanup resources
   */
  close(): void {
    // Flush any buffered logs
    // In a more complex implementation, this would handle async writes
  }
}

// ============================================================================
// Singleton instance and factory functions
// ============================================================================

let globalLogger: Logger | null = null;

/**
 * Initialize the global logger
 */
function initLogger(config?: Partial<LoggerConfig>): Logger {
  if (!globalLogger) {
    globalLogger = new Logger(config);
  }
  return globalLogger;
}

/**
 * Create a component-scoped logger
 * This is the main factory function for creating loggers
 */
export function createLogger(component: LogComponent): ComponentLogger {
  const logger = initLogger();
  return logger.createLogger(component);
}

/**
 * Get the global logger instance
 */
export function getGlobalLogger(): Logger {
  return initLogger();
}

/**
 * Legacy default logger for backward compatibility
 * @deprecated Use createLogger() instead
 */
const logger = new ComponentLogger('system', initLogger());

export default logger;
export { Logger };
