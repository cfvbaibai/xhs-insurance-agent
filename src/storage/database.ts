/**
 * SQLite Database Interface for XHS Insurance Agent
 * Schema from RELEASE-PLAN.md section 4.2
 */

import SqliteDatabase from 'better-sqlite3';
import { existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import logger from '../utils/logger.js';
import type { Post, Comment, Lead, Notification } from './models.js';

export interface SystemStateRecord {
  key: string;
  value: string;
  updated_at: string;
}

/**
 * Database class for all database operations
 */
export class Database {
  private db: SqliteDatabase.Database | null = null;
  private dbPath: string;

  constructor(dbPath: string = './data/leads.db') {
    this.dbPath = dbPath;
  }

  /**
   * Initialize database connection and create tables
   */
  init(): void {
    const dir = dirname(this.dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    this.db = new SqliteDatabase(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');

    this.createTables();

    logger.info('database', 'Database initialized', { path: this.dbPath });
  }

  /**
   * Create all database tables according to schema
   */
  private createTables(): void {
    if (!this.db) return;

    // Posts table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author_id TEXT,
        author_name TEXT,
        like_count INTEGER DEFAULT 0,
        comment_count INTEGER DEFAULT 0,
        collect_count INTEGER DEFAULT 0,
        keyword TEXT,
        title_attitude TEXT CHECK(title_attitude IN ('positive', 'neutral', 'negative')),
        post_url TEXT,
        discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        processed_at DATETIME
      );
      CREATE INDEX IF NOT EXISTS idx_posts_discovered ON posts(discovered_at);
      CREATE INDEX IF NOT EXISTS idx_posts_keyword ON posts(keyword);
    `);

    // Comments table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        post_id TEXT NOT NULL,
        content TEXT,
        author_name TEXT,
        purchase_potential REAL DEFAULT 0,
        is_prospect BOOLEAN DEFAULT 0,
        classified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (post_id) REFERENCES posts(id)
      );
      CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
      CREATE INDEX IF NOT EXISTS idx_comments_prospect ON comments(is_prospect);
    `);

    // Leads table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY,
        post_id TEXT NOT NULL,
        combined_potential REAL DEFAULT 0,
        prospect_count INTEGER DEFAULT 0,
        status TEXT DEFAULT 'new' CHECK(status IN ('new', 'notified', 'viewed', 'contacted')),
        notified_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (post_id) REFERENCES posts(id)
      );
      CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
      CREATE INDEX IF NOT EXISTS idx_leads_potential ON leads(combined_potential DESC);
    `);

    // Notifications table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        lead_id TEXT NOT NULL,
        receiver_id TEXT NOT NULL,
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        status TEXT DEFAULT 'sent',
        FOREIGN KEY (lead_id) REFERENCES leads(id)
      );
    `);

    // System state table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS system_state (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_system_state_updated ON system_state(updated_at);
    `);
  }

  /**
   * Close database connection
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      logger.info('database', 'Database connection closed');
    }
  }

  /**
   * Get a system state value by key
   */
  getSystemState(key: string): string | null {
    if (!this.db) {
      logger.error('database', 'Database not initialized', undefined, { key });
      return null;
    }

    try {
      const stmt = this.db.prepare('SELECT value FROM system_state WHERE key = ?');
      const result = stmt.get(key) as { value: string } | undefined;
      return result?.value || null;
    } catch (error) {
      logger.error('database', 'Failed to get system state', String(error), { key });
      return null;
    }
  }

  /**
   * Set a system state value
   */
  setSystemState(key: string, value: string): void {
    if (!this.db) {
      logger.error('database', 'Database not initialized', undefined, { key, value });
      return;
    }

    try {
      const stmt = this.db.prepare(`
        INSERT INTO system_state (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = CURRENT_TIMESTAMP
      `);
      stmt.run(key, value);
    } catch (error) {
      logger.error('database', 'Failed to set system state', String(error), { key, value });
    }
  }

  /**
   * Delete a system state value
   */
  deleteSystemState(key: string): void {
    if (!this.db) {
      logger.error('database', 'Database not initialized', undefined, { key });
      return;
    }

    try {
      const stmt = this.db.prepare('DELETE FROM system_state WHERE key = ?');
      stmt.run(key);
    } catch (error) {
      logger.error('database', 'Failed to delete system state', String(error), { key });
    }
  }

  /**
   * Get all system state records
   */
  getAllSystemState(): Record<string, string> {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return {};
    }

    try {
      const stmt = this.db.prepare('SELECT key, value FROM system_state');
      const records = stmt.all() as SystemStateRecord[];
      const result: Record<string, string> = {};
      for (const record of records) {
        result[record.key] = record.value;
      }
      return result;
    } catch (error) {
      logger.error('database', 'Failed to get all system state', String(error));
      return {};
    }
  }

  /**
   * Execute a raw query (for advanced use cases)
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  executeQuery(sql: string, params: any[] = []): any {
    if (!this.db) {
      logger.error('database', 'Database not initialized', undefined, { sql });
      return null;
    }

    try {
      const stmt = this.db.prepare(sql);
      return stmt.get(...params);
    } catch (error) {
      logger.error('database', 'Failed to execute query', String(error), { sql, params });
      return null;
    }
  }

  // ========================================================================
  // Post Operations
  // ========================================================================

  /**
   * Get a post by ID
   */
  getPost(postId: string): Post | null {
    if (!this.db) {
      logger.error('database', 'Database not initialized', undefined, { postId });
      return null;
    }

    try {
      const stmt = this.db.prepare('SELECT * FROM posts WHERE id = ?');
      const row = stmt.get(postId) as any;
      if (!row) return null;

      return {
        id: row.id,
        title: row.title,
        author_id: row.author_id,
        author_name: row.author_name,
        like_count: row.like_count,
        comment_count: row.comment_count,
        collect_count: row.collect_count,
        keyword: row.keyword,
        title_attitude: row.title_attitude,
        post_url: row.post_url,
        discovered_at: new Date(row.discovered_at),
        processed_at: new Date(row.processed_at),
      };
    } catch (error) {
      logger.error('database', 'Failed to get post', String(error), { postId });
      return null;
    }
  }

  /**
   * Save a post (insert or update)
   * @returns true if inserted (new), false if updated (existed)
   */
  savePost(post: Post): boolean {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return false;
    }

    try {
      const existing = this.getPost(post.id);

      const stmt = this.db.prepare(`
        INSERT INTO posts (
          id, title, author_id, author_name, like_count, comment_count,
          collect_count, keyword, title_attitude, post_url, discovered_at, processed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          author_id = excluded.author_id,
          author_name = excluded.author_name,
          like_count = excluded.like_count,
          comment_count = excluded.comment_count,
          collect_count = excluded.collect_count,
          keyword = excluded.keyword,
          title_attitude = excluded.title_attitude,
          post_url = excluded.post_url,
          processed_at = excluded.processed_at
      `);

      stmt.run(
        post.id,
        post.title,
        post.author_id,
        post.author_name,
        post.like_count,
        post.comment_count,
        post.collect_count,
        post.keyword,
        post.title_attitude,
        post.post_url,
        post.discovered_at.toISOString(),
        post.processed_at.toISOString()
      );

      return !existing;
    } catch (error) {
      logger.error('database', 'Failed to save post', String(error), { postId: post.id });
      return false;
    }
  }

  // ========================================================================
  // Comment Operations
  // ========================================================================

  /**
   * Save a comment (insert or update)
   */
  saveComment(comment: Comment): void {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return;
    }

    try {
      const stmt = this.db.prepare(`
        INSERT INTO comments (
          id, post_id, content, author_name, purchase_potential, is_prospect, classified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          post_id = excluded.post_id,
          content = excluded.content,
          author_name = excluded.author_name,
          purchase_potential = excluded.purchase_potential,
          is_prospect = excluded.is_prospect,
          classified_at = excluded.classified_at
      `);

      stmt.run(
        comment.id,
        comment.post_id,
        comment.content,
        comment.author_name,
        comment.purchase_potential,
        comment.is_prospect ? 1 : 0,
        comment.classified_at.toISOString()
      );
    } catch (error) {
      logger.error('database', 'Failed to save comment', String(error), { commentId: comment.id });
    }
  }

  /**
   * Get comments for a post
   */
  getComments(postId: string, isProspectOnly: boolean = false): Comment[] {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return [];
    }

    try {
      let sql = 'SELECT * FROM comments WHERE post_id = ?';
      if (isProspectOnly) {
        sql += ' AND is_prospect = 1';
      }
      sql += ' ORDER BY purchase_potential DESC';

      const stmt = this.db.prepare(sql);
      const rows = stmt.all(postId) as any[];

      return rows.map(row => ({
        id: row.id,
        post_id: row.post_id,
        content: row.content,
        author_name: row.author_name,
        author_id: row.author_id || '',
        purchase_potential: row.purchase_potential,
        is_prospect: row.is_prospect === 1,
        classified_at: new Date(row.classified_at),
      }));
    } catch (error) {
      logger.error('database', 'Failed to get comments', String(error), { postId });
      return [];
    }
  }

  // ========================================================================
  // Lead Operations
  // ========================================================================

  /**
   * Save a lead (insert or update)
   */
  saveLead(lead: Lead): void {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return;
    }

    try {
      const stmt = this.db.prepare(`
        INSERT INTO leads (
          id, post_id, combined_potential, prospect_count, status, notified_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          post_id = excluded.post_id,
          combined_potential = excluded.combined_potential,
          prospect_count = excluded.prospect_count,
          status = excluded.status,
          notified_at = excluded.notified_at
      `);

      stmt.run(
        lead.id,
        lead.post_id,
        lead.combined_potential,
        lead.prospect_count,
        lead.status,
        lead.notified_at ? lead.notified_at.toISOString() : null,
        lead.created_at.toISOString()
      );
    } catch (error) {
      logger.error('database', 'Failed to save lead', String(error), { leadId: lead.id });
    }
  }

  /**
   * Get recent leads
   */
  getRecentLeads(limit: number = 50, status?: string): Lead[] {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return [];
    }

    try {
      let sql = 'SELECT * FROM leads';
      const params: any[] = [];

      if (status) {
        sql += ' WHERE status = ?';
        params.push(status);
      }

      sql += ' ORDER BY created_at DESC LIMIT ?';
      params.push(limit);

      const stmt = this.db.prepare(sql);
      const rows = stmt.all(...params) as any[];

      return rows.map(row => ({
        id: row.id,
        post_id: row.post_id,
        combined_potential: row.combined_potential,
        prospect_count: row.prospect_count,
        status: row.status,
        notified_at: row.notified_at ? new Date(row.notified_at) : null,
        created_at: new Date(row.created_at),
      }));
    } catch (error) {
      logger.error('database', 'Failed to get recent leads', String(error));
      return [];
    }
  }

  /**
   * Mark a lead as notified
   */
  markLeadNotified(leadId: string): boolean {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return false;
    }

    try {
      const stmt = this.db.prepare(`
        UPDATE leads SET status = 'notified', notified_at = CURRENT_TIMESTAMP WHERE id = ?
      `);
      const result = stmt.run(leadId);
      return result.changes > 0;
    } catch (error) {
      logger.error('database', 'Failed to mark lead notified', String(error), { leadId });
      return false;
    }
  }

  /**
   * Get lead details with post and comments
   */
  getLeadDetails(leadId: string): {
    lead: Lead | null;
    post: Post | null;
    comments: Comment[];
  } {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return { lead: null, post: null, comments: [] };
    }

    try {
      const leadStmt = this.db.prepare('SELECT * FROM leads WHERE id = ?');
      const leadRow = leadStmt.get(leadId) as any;

      if (!leadRow) {
        return { lead: null, post: null, comments: [] };
      }

      const lead: Lead = {
        id: leadRow.id,
        post_id: leadRow.post_id,
        combined_potential: leadRow.combined_potential,
        prospect_count: leadRow.prospect_count,
        status: leadRow.status,
        notified_at: leadRow.notified_at ? new Date(leadRow.notified_at) : null,
        created_at: new Date(leadRow.created_at),
      };

      const post = this.getPost(lead.post_id);
      const comments = this.getComments(lead.post_id, true);

      return { lead, post, comments };
    } catch (error) {
      logger.error('database', 'Failed to get lead details', String(error), { leadId });
      return { lead: null, post: null, comments: [] };
    }
  }

  // ========================================================================
  // Notification Operations
  // ========================================================================

  /**
   * Save a notification record
   */
  saveNotification(notification: Notification): void {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return;
    }

    try {
      const stmt = this.db.prepare(`
        INSERT INTO notifications (id, lead_id, receiver_id, sent_at, status)
        VALUES (?, ?, ?, ?, ?)
      `);

      stmt.run(
        notification.id,
        notification.lead_id,
        notification.receiver_id,
        notification.sent_at.toISOString(),
        notification.status
      );
    } catch (error) {
      logger.error('database', 'Failed to save notification', String(error), { notificationId: notification.id });
    }
  }

  // ========================================================================
  // Cleanup Operations
  // ========================================================================

  /**
   * Delete old data based on retention policy
   */
  cleanupOldData(
    postsDays: number,
    leadsDays: number,
    notificationsDays: number
  ): { postsDeleted: number; leadsDeleted: number; notificationsDeleted: number } {
    if (!this.db) {
      logger.error('database', 'Database not initialized');
      return { postsDeleted: 0, leadsDeleted: 0, notificationsDeleted: 0 };
    }

    try {
      const postsStmt = this.db.prepare(`
        DELETE FROM posts WHERE discovered_at < datetime('now', '-' || ? || ' days')
      `);
      const postsResult = postsStmt.run(postsDays);

      const leadsStmt = this.db.prepare(`
        DELETE FROM leads WHERE created_at < datetime('now', '-' || ? || ' days')
      `);
      const leadsResult = leadsStmt.run(leadsDays);

      const notificationsStmt = this.db.prepare(`
        DELETE FROM notifications WHERE sent_at < datetime('now', '-' || ? || ' days')
      `);
      const notificationsResult = notificationsStmt.run(notificationsDays);

      return {
        postsDeleted: postsResult.changes,
        leadsDeleted: leadsResult.changes,
        notificationsDeleted: notificationsResult.changes,
      };
    } catch (error) {
      logger.error('database', 'Failed to cleanup old data', String(error));
      return { postsDeleted: 0, leadsDeleted: 0, notificationsDeleted: 0 };
    }
  }
}

// Singleton instance
let dbInstance: Database | null = null;

/**
 * Get or create database instance
 */
export function getDatabase(dbPath?: string): Database {
  if (!dbInstance) {
    dbInstance = new Database(dbPath);
    dbInstance.init();
  }
  return dbInstance;
}

/**
 * Close database connection
 */
export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

// ============================================================================
// Standalone functions for convenience (matching task requirements)
// ============================================================================

/**
 * Initialize the database connection and create tables
 * @param dbPath - Path to the SQLite database file
 */
export function initDatabase(dbPath: string = './data/leads.db'): Database {
  return getDatabase(dbPath);
}

/**
 * Get a post by ID
 */
export function getPost(postId: string): ReturnType<Database['getPost']> {
  return getDatabase().getPost(postId);
}

/**
 * Save a post to the database
 */
export function savePost(post: Post): ReturnType<Database['savePost']> {
  return getDatabase().savePost(post);
}

/**
 * Save a comment to the database
 */
export function saveComment(comment: Comment): void {
  getDatabase().saveComment(comment);
}

/**
 * Save a lead to the database
 */
export function saveLead(lead: Lead): void {
  getDatabase().saveLead(lead);
}

/**
 * Mark a lead as notified
 */
export function markLeadNotified(leadId: string): boolean {
  return getDatabase().markLeadNotified(leadId);
}

/**
 * Get recent leads
 */
export function getRecentLeads(limit?: number, status?: string): Lead[] {
  return getDatabase().getRecentLeads(limit, status);
}
