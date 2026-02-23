/**
 * Lead Aggregation Module
 * Combines post and comment classifications to create leads
 * Applies business rules to determine if a lead is worth pursuing
 */

import type {
  Lead,
  Post,
  Comment,
  CommentClassification,
  TitleClassification
} from "../storage/models.js";
import { getConfig } from "../config/index.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger('pipeline');

/**
 * Lead creation result
 */
export interface LeadAggregationResult {
  lead: Lead | null;
  reason?: string;
}

/**
 * Extended comment with classification
 */
interface ClassifiedComment {
  comment: Comment;
  classification: CommentClassification;
}

/**
 * Calculate combined potential from post and comments
 * Uses formula: max(post_potential, max_comment_potential * 1.1)
 * This ensures high-potential commenters boost the overall score
 *
 * @param postPotential - Base potential from title classification
 * @param maxCommentPotential - Highest potential from comments
 * @returns Combined potential score (0.0-1.0)
 */
export function calculateCombinedPotential(
  postPotential: number,
  maxCommentPotential: number
): number {
  // If no comments or low comment potential, use post potential
  if (maxCommentPotential < 0.4) {
    return postPotential;
  }

  // High potential commenters boost the score
  // Formula: max(post_potential, comment_potential * 1.1) capped at 1.0
  const boostedCommentPotential = Math.min(1.0, maxCommentPotential * 1.1);
  return Math.max(postPotential, boostedCommentPotential);
}

/**
 * Convert title attitude to potential score
 *
 * @param attitude - Title attitude classification
 * @returns Potential score (0.0-1.0)
 */
function attitudeToPotential(attitude: TitleClassification["attitude"]): number {
  switch (attitude) {
    case "positive":
      return 0.5; // Positive posts have baseline potential
    case "neutral":
      return 0.4; // Neutral posts have slightly lower baseline
    case "negative":
      return 0.1; // Negative posts should be skipped
    default:
      return 0.3;
  }
}

/**
 * Create a lead from post and comment data
 *
 * @param post - Post data
 * @param titleAttitude - Title classification result
 * @param classifiedComments - Array of classified comments
 * @returns Lead aggregation result
 */
export function aggregateLead(
  post: Post,
  titleAttitude: TitleClassification,
  classifiedComments: ClassifiedComment[]
): LeadAggregationResult {
  const config = getConfig();
  const threshold = config.notification.leadThreshold;

  // Extract prospect data
  const prospectComments = classifiedComments.filter(cc => cc.classification.is_prospect);
  const prospectCount = prospectComments.length;

  // Calculate potentials
  const postPotential = attitudeToPotential(titleAttitude.attitude);
  const commentPotentials = classifiedComments
    .map(cc => cc.classification.purchase_potential);
  const maxCommentPotential = commentPotentials.length > 0
    ? Math.max(...commentPotentials)
    : 0;

  // Calculate combined potential
  const combinedPotential = calculateCombinedPotential(postPotential, maxCommentPotential);

  logger.debug( "Calculating lead potential", {
    input: {
      postId: post.id,
      postPotential,
      maxCommentPotential,
      prospectCount
    },
    output: {
      combinedPotential,
      meetsThreshold: combinedPotential >= threshold.minPotential
    }
  });

  // Check if lead meets threshold criteria
  if (combinedPotential < threshold.minPotential) {
    return {
      lead: null,
      reason: `Combined potential ${combinedPotential.toFixed(2)} below threshold ${threshold.minPotential}`
    };
  }

  if (prospectCount < threshold.minProspectCount) {
    return {
      lead: null,
      reason: `Prospect count ${prospectCount} below threshold ${threshold.minProspectCount}`
    };
  }

  // Create lead
  const lead: Lead = {
    id: generateLeadId(post.id),
    post_id: post.id,
    combined_potential: combinedPotential,
    prospect_count: prospectCount,
    status: "new",
    notified_at: null,
    created_at: new Date(),
  };

  logger.success("Lead created", {
    output: {
      leadId: lead.id,
      postId: post.id,
      combinedPotential: lead.combined_potential,
      prospectCount: lead.prospect_count
    }
  });

  return { lead };
}

/**
 * Generate unique lead ID
 */
function generateLeadId(postId: string): string {
  return `lead_${postId}_${Date.now()}`;
}

/**
 * Aggregate leads from multiple posts
 *
 * @param postsWithClassifications - Array of posts with their classifications
 * @returns Array of created leads
 */
export function aggregateLeads(
  postsWithClassifications: Array<{
    post: Post;
    titleAttitude: TitleClassification;
    classifiedComments: ClassifiedComment[];
  }>
): Lead[] {
  const leads: Lead[] = [];
  const skipped: Array<{ postId: string; reason: string }> = [];

  logger.info( "Starting lead aggregation", {
    input: { postCount: postsWithClassifications.length }
  });

  for (const { post, titleAttitude, classifiedComments } of postsWithClassifications) {
    const result = aggregateLead(post, titleAttitude, classifiedComments);

    if (result.lead) {
      leads.push(result.lead);
    } else if (result.reason) {
      skipped.push({ postId: post.id, reason: result.reason });
    }
  }

  logger.info( "Lead aggregation completed", {
    output: {
      leadsCreated: leads.length,
      postsSkipped: skipped.length,
      skipReasons: skipped.reduce((acc, s) => {
        acc[s.reason] = (acc[s.reason] || 0) + 1;
        return acc;
      }, {} as Record<string, number>)
    }
  });

  return leads;
}

/**
 * Create comment objects from classified comments
 * This is a helper to convert classified comment data to storage format
 *
 * @param postId - Post ID
 * @param classifiedComments - Array of classified comments
 * @returns Array of Comment objects for storage
 */
export function createCommentRecords(
  postId: string,
  classifiedComments: ClassifiedComment[]
): Comment[] {
  return classifiedComments.map(({ comment, classification }) => ({
    ...comment,
    post_id: postId,
    purchase_potential: classification.purchase_potential,
    is_prospect: classification.is_prospect,
    classified_at: new Date(),
  }));
}

/**
 * Create post object from raw post and title classification
 * This is a helper to convert post data to storage format
 *
 * @param rawPost - Raw post data
 * @param titleAttitude - Title classification result
 * @returns Post object for storage
 */
export function createPostRecord(
  rawPost: any, // RawPost from crawler
  titleAttitude: TitleClassification
): Post {
  return {
    id: rawPost.noteId || rawPost.id,
    title: rawPost.displayTitle,
    author_id: rawPost.user?.userId || "",
    author_name: rawPost.user?.nickname || "Unknown",
    like_count: rawPost.likedCount || 0,
    comment_count: rawPost.commentCount || 0,
    collect_count: rawPost.collectedCount || 0,
    keyword: rawPost.keyword || "",
    title_attitude: titleAttitude.attitude,
    post_url: rawPost.postUrl || "",
    discovered_at: rawPost.discoveredAt ? new Date(rawPost.discoveredAt) : new Date(),
    processed_at: new Date(),
  };
}

/**
 * Sort leads by potential (highest first)
 *
 * @param leads - Array of leads to sort
 * @returns Sorted array of leads
 */
export function sortLeadsByPotential(leads: Lead[]): Lead[] {
  return [...leads].sort((a, b) => b.combined_potential - a.combined_potential);
}

/**
 * Filter leads by potential threshold
 *
 * @param leads - Array of leads to filter
 * @param minPotential - Minimum potential threshold
 * @returns Filtered array of leads
 */
export function filterLeadsByPotential(leads: Lead[], minPotential: number): Lead[] {
  return leads.filter(lead => lead.combined_potential >= minPotential);
}
