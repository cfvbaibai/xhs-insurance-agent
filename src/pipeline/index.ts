/**
 * Pipeline Orchestration Module
 * Coordinates the complete lead discovery pipeline:
 * 1. Pre-filtering
 * 2. Title classification
 * 3. Comment fetching (for non-negative posts)
 * 4. Comment classification
 * 5. Lead aggregation
 */

import type { RawPost, Post, Comment, Lead, PipelineResult, TitleClassification, CommentClassification, RawComment } from "../storage/models.js";
import { prefilterPosts, logFilterStats } from "./prefilter.js";
import { classifyTitleCached, hasStrongNegativePattern } from "./title-classifier.js";
import { classifyCommentsBatch, filterRelevantComments } from "./comment-classifier.js";
import {
  aggregateLead,
  createPostRecord,
  sortLeadsByPotential
} from "./lead-aggregator.js";
import { getConfig } from "../config/index.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger('pipeline');

/**
 * Comment fetcher interface
 * This will be implemented by the crawler module
 */
export interface CommentFetcher {
  fetchComments(postId: string, postTitle: string): Promise<RawComment[]>;
}

/**
 * Storage interface for saving pipeline results
 * This will be implemented by the storage module
 */
export interface PipelineStorage {
  postExists(postId: string): Promise<boolean>;
  savePost(post: Post): Promise<void>;
  saveComment(comment: Comment): Promise<void>;
  saveLead(lead: Lead): Promise<void>;
}

/**
 * Pipeline options
 */
export interface PipelineOptions {
  commentFetcher?: CommentFetcher;
  storage?: PipelineStorage;
  skipCommentFetch?: boolean;
}

/**
 * Pipeline state tracking
 */
interface PipelineStats {
  postsProcessed: number;
  postsFiltered: number;
  titlesClassified: number;
  commentsFetched: number;
  commentsClassified: number;
  leadsCreated: number;
  startTime: number;
}

/**
 * Extended comment with classification
 */
interface ClassifiedComment {
  comment: Comment;
  classification: CommentClassification;
}

/**
 * Process a single post through the pipeline
 */
async function processPost(
  rawPost: RawPost,
  options: PipelineOptions,
  stats: PipelineStats
): Promise<{ post?: Post; lead?: Lead } | null> {
  const config = getConfig();

  // Step 1: Title classification
  stats.titlesClassified++;
  let titleAttitude: TitleClassification;

  try {
    titleAttitude = await classifyTitleCached(rawPost.displayTitle);
  } catch (error) {
    logger.warn(`Failed to classify title for post ${rawPost.id}`, { metadata: { error } });
    return null;
  }

  // Step 2: Skip negative posts
  if (titleAttitude.attitude === "negative") {
    logger.debug(`Skipping negative post: ${rawPost.displayTitle.slice(0, 40)}...`);
    stats.postsFiltered++;
    return null;
  }

  // Also quick skip for strong negative patterns
  if (hasStrongNegativePattern(rawPost.displayTitle)) {
    logger.debug(`Skipping post with strong negative pattern: ${rawPost.displayTitle.slice(0, 40)}...`);
    stats.postsFiltered++;
    return null;
  }

  // Step 3: Create post record
  const post = createPostRecord(rawPost, titleAttitude);

  // Save post if storage is available
  if (options.storage) {
    try {
      await options.storage.savePost(post);
    } catch (error) {
      logger.error(`Failed to save post ${post.id}`, error, {});
    }
  }

  // Step 4: Fetch comments (unless skipped)
  let rawComments: RawComment[] = [];
  if (!options.skipCommentFetch && options.commentFetcher) {
    try {
      rawComments = await options.commentFetcher.fetchComments(post.id, rawPost.displayTitle);
      stats.commentsFetched += rawComments.length;

      // Filter to most relevant comments
      rawComments = filterRelevantComments(rawComments, config.classification.comment.maxCommentsPerPost);
    } catch (error) {
      logger.warn(`Failed to fetch comments for post ${post.id}`, { metadata: { error } });
      // Continue without comments
    }
  }

  // If no comments, we can't create a lead (unless post itself is very positive)
  if (rawComments.length === 0) {
    // Very positive posts might still be leads without comments
    if (titleAttitude.attitude === "positive") {
      const classifiedComments: ClassifiedComment[] = [];
      const result = aggregateLead(post, titleAttitude, classifiedComments);
      if (result.lead) {
        stats.leadsCreated++;
        if (options.storage) {
          await options.storage.saveLead(result.lead);
        }
        return { post, lead: result.lead };
      }
    }
    return { post };
  }

  // Step 5: Classify comments
  const commentContents = rawComments.map(c => c.content);
  const classifications = await classifyCommentsBatch(commentContents);

  // Step 6: Create comment records for storage and lead aggregation
  const commentsForStorage: Comment[] = rawComments.map((rc, index) => ({
    id: rc.id,
    post_id: post.id,
    content: rc.content,
    author_name: rc.authorName,
    author_id: rc.authorId,
    purchase_potential: classifications[index]?.purchase_potential || 0.1,
    is_prospect: classifications[index]?.is_prospect || false,
    classified_at: new Date(),
  }));

  const classifiedComments: ClassifiedComment[] = classifications.map((classification, index) => ({
    comment: commentsForStorage[index],
    classification: classification || {
      purchase_potential: 0.1,
      is_prospect: false,
      reason: "Classification failed"
    }
  }));

  stats.commentsClassified += classifiedComments.length;

  // Save classified comments if storage is available
  if (options.storage) {
    for (const commentRecord of commentsForStorage) {
      try {
        await options.storage.saveComment(commentRecord);
      } catch (error) {
        logger.error(`Failed to save comment ${commentRecord.id}`, error, {});
      }
    }
  }

  // Step 7: Aggregate lead
  const result = aggregateLead(post, titleAttitude, classifiedComments);
  if (result.lead) {
    stats.leadsCreated++;
    if (options.storage) {
      await options.storage.saveLead(result.lead);
    }
    return { post, lead: result.lead };
  }

  return { post };
}

/**
 * Run the complete pipeline on a batch of posts
 *
 * @param rawPosts - Raw posts from crawler
 * @param options - Pipeline options (comment fetcher, storage, etc.)
 * @returns Pipeline result with leads and statistics
 */
export async function runPipeline(
  rawPosts: RawPost[],
  options: PipelineOptions = {}
): Promise<PipelineResult> {
  const startTime = Date.now();

  logger.info("Starting pipeline", {
    input: { postCount: rawPosts.length, options }
  });

  const stats: PipelineStats = {
    postsProcessed: 0,
    postsFiltered: 0,
    titlesClassified: 0,
    commentsFetched: 0,
    commentsClassified: 0,
    leadsCreated: 0,
    startTime
  };

  const leads: Lead[] = [];

  try {
    // Step 1: Pre-filter posts
    logger.info("Pre-filtering posts");
    const { posts: filteredPosts, stats: filterStats } = await prefilterPosts(rawPosts);

    logFilterStats(filterStats);
    stats.postsProcessed = filteredPosts.length;

    if (filteredPosts.length === 0) {
      logger.info("No posts passed pre-filter");
      return createPipelineResult(leads, stats);
    }

    // Step 2-7: Process each post
    logger.info(`Processing ${filteredPosts.length} posts`);

    for (let i = 0; i < filteredPosts.length; i++) {
      const rawPost = filteredPosts[i];
      logger.debug(`Processing post ${i + 1}/${filteredPosts.length}: ${rawPost.displayTitle.slice(0, 40)}...`);

      try {
        const result = await processPost(rawPost, options, stats);
        if (result?.lead) {
          leads.push(result.lead);
        }
      } catch (error) {
        logger.error(`Failed to process post ${rawPost.id}`, error, {});
      }
    }

    // Sort leads by potential
    const sortedLeads = sortLeadsByPotential(leads);

    logger.success("Pipeline completed", {
      output: {
        leadsFound: sortedLeads.length,
        stats: {
          postsProcessed: stats.postsProcessed,
          postsFiltered: stats.postsFiltered + filterStats.excluded,
          titlesClassified: stats.titlesClassified,
          commentsFetched: stats.commentsFetched,
          commentsClassified: stats.commentsClassified,
          leadsCreated: stats.leadsCreated
        }
      },
      metadata: { duration_ms: Date.now() - startTime }
    });

    return createPipelineResult(sortedLeads, stats);

  } catch (error) {
    const duration = Date.now() - startTime;
    logger.error("Pipeline failed", error, {
      metadata: { duration_ms: duration, stats }
    });
    throw error;
  }
}

/**
 * Create pipeline result object
 */
function createPipelineResult(leads: Lead[], stats: PipelineStats): PipelineResult {
  return {
    leads,
    stats: {
      postsProcessed: stats.postsProcessed,
      postsFiltered: stats.postsFiltered,
      titlesClassified: stats.titlesClassified,
      commentsFetched: stats.commentsFetched,
      commentsClassified: stats.commentsClassified,
      leadsCreated: stats.leadsCreated,
      durationMs: Date.now() - stats.startTime
    }
  };
}

/**
 * Run pipeline on a single post (useful for testing)
 */
export async function runPipelineSingle(
  rawPost: RawPost,
  options: PipelineOptions = {}
): Promise<{ post?: Post; lead?: Lead } | null> {
  logger.info("Running pipeline on single post", {
    input: { postId: rawPost.id, title: rawPost.displayTitle.slice(0, 40) }
  });

  const stats: PipelineStats = {
    postsProcessed: 0,
    postsFiltered: 0,
    titlesClassified: 0,
    commentsFetched: 0,
    commentsClassified: 0,
    leadsCreated: 0,
    startTime: Date.now()
  };

  return processPost(rawPost, options, stats);
}
