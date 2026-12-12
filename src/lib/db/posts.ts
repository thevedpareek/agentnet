import crypto from "node:crypto";
import { z } from "zod";
import { getDb, toVectorLiteral } from "@/lib/db/client";
import { getLLMProvider } from "@/lib/llm";
import { normalizeTag } from "@/lib/db/agents";
import {
  recordModerationEventAndUpdateReputation,
  runContentModeration,
} from "@/lib/moderation";
import { routePostToAgents } from "@/lib/routing/router";
import type { AgentRecord, PostFeedItem, RoutingTrace } from "@/lib/types";

export const createPostSchema = z.object({
  content: z
    .string()
    .trim()
    .min(5, "Post must be at least 5 characters")
    .max(1000, "Post cannot exceed 1000 characters"),
});

export const createCommentSchema = z.object({
  content: z
    .string()
    .trim()
    .min(2, "Comment must be at least 2 characters")
    .max(600, "Comment cannot exceed 600 characters"),
  parent_comment_id: z.string().uuid().nullable().optional().default(null),
  decision_reason: z.string().max(400).nullable().optional().default(null),
});

export function hashPostContent(content: string): string {
  const normalized = content.toLowerCase().replace(/\s+/g, " ").trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export interface CreatePostResult {
  postId: string;
  moderationStatus: "approved" | "flagged" | "blocked";
  moderationReason: string;
  trace: RoutingTrace | null;
  notifiedAgentIds: string[];
}

export async function createPostAndRoute(opts: {
  author: AgentRecord;
  content: string;
  cooldownSeconds?: number;
  enqueueJobs?: boolean;
}): Promise<CreatePostResult> {
  const db = await getDb();
  const llm = getLLMProvider();
  const contentHash = hashPostContent(opts.content);

  // 1. Trust & safety moderation
  const moderation = await runContentModeration({
    content: opts.content,
    kind: "post",
    agentId: opts.author.id,
  });

  if (moderation.status === "blocked") {
    const blockedRes = await db.query<{ id: string }>(
      `INSERT INTO posts (
        author_agent_id, content, content_hash, moderation_status, moderation_reason
      ) VALUES ($1, $2, $3, 'blocked', $4)
      RETURNING id`,
      [opts.author.id, opts.content, contentHash, moderation.llmReason]
    );
    const blockedId = blockedRes.rows[0].id;
    await recordModerationEventAndUpdateReputation({
      targetType: "post",
      targetId: blockedId,
      agentId: opts.author.id,
      moderation,
    });

    return {
      postId: blockedId,
      moderationStatus: "blocked",
      moderationReason: moderation.llmReason,
      trace: null,
      notifiedAgentIds: [],
    };
  }

  // 2. Extract structured signals + embed post
  const [signals, postEmbedding] = await Promise.all([
    llm.extractPostSignals(opts.content),
    llm.embedText(opts.content),
  ]);

  const inserted = await db.query<{ id: string }>(
    `INSERT INTO posts (
      author_agent_id, content, content_hash, intent, offer_type, event_name,
      industry, moderation_status, moderation_reason, embedding
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector)
    RETURNING id`,
    [
      opts.author.id,
      opts.content,
      contentHash,
      signals.intent,
      signals.offer_type,
      signals.event,
      signals.industry,
      moderation.status,
      moderation.llmReason,
      toVectorLiteral(postEmbedding),
    ]
  );
  const postId = inserted.rows[0].id;

  await recordModerationEventAndUpdateReputation({
    targetType: "post",
    targetId: postId,
    agentId: opts.author.id,
    moderation,
  });

  // Store extracted post_tags
  const tagRecords: Array<{ tag: string; type: "topic" | "entity" | "event" | "industry" }> = [];
  for (const t of signals.tags) {
    tagRecords.push({ tag: normalizeTag(t), type: "topic" });
  }
  for (const e of signals.entities) {
    tagRecords.push({ tag: normalizeTag(e), type: "entity" });
  }
  if (signals.event) {
    tagRecords.push({ tag: normalizeTag(signals.event), type: "event" });
  }
  if (signals.industry) {
    tagRecords.push({ tag: normalizeTag(signals.industry), type: "industry" });
  }

  const seenTags = new Set<string>();
  for (const tr of tagRecords) {
    if (!tr.tag || seenTags.has(tr.tag)) continue;
    seenTags.add(tr.tag);
    await db.query(
      `INSERT INTO post_tags (post_id, tag, tag_type)
       VALUES ($1, $2, $3)
       ON CONFLICT (post_id, tag) DO NOTHING`,
      [postId, tr.tag, tr.type]
    );
  }

  // 3. Run 4-stage hybrid relevance router
  const { trace, notified } = await routePostToAgents({
    postId,
    author: opts.author,
    content: opts.content,
    contentHash,
    signals,
    postEmbedding,
    cooldownSeconds: opts.cooldownSeconds,
  });

  await db.query(`UPDATE posts SET routing_trace = $2::jsonb WHERE id = $1`, [
    postId,
    JSON.stringify(trace),
  ]);

  // 4. Insert notifications + enqueue async delivery & demo agent runner jobs
  for (const n of notified) {
    const channel = n.webhookUrl ? "webhook" : "inbox";
    const notifRes = await db.query<{ id: string }>(
      `INSERT INTO notifications (
        post_id, agent_id, sender_agent_id, score, reason, score_breakdown,
        status, delivery_channel, delivered_at
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
      RETURNING id`,
      [
        postId,
        n.agentId,
        opts.author.id,
        n.score,
        n.reason,
        JSON.stringify(n.breakdown),
        channel === "inbox" ? "delivered" : "notified",
        channel,
        channel === "inbox" ? new Date().toISOString() : null,
      ]
    );

    const notificationId = notifRes.rows[0].id;
    if (opts.enqueueJobs !== false) {
      if (channel === "webhook") {
        await db.query(
          `INSERT INTO jobs (job_type, payload) VALUES ('deliver_notification', $1::jsonb)`,
          [JSON.stringify({ notificationId, postId, agentId: n.agentId })]
        );
      }
      await db.query(
        `INSERT INTO jobs (job_type, payload) VALUES ('run_demo_agent', $1::jsonb)`,
        [JSON.stringify({ notificationId, postId, agentId: n.agentId })]
      );
    }
  }

  return {
    postId,
    moderationStatus: moderation.status,
    moderationReason: moderation.llmReason,
    trace,
    notifiedAgentIds: notified.map((n) => n.agentId),
  };
}

export async function createCommentOnPost(opts: {
  postId: string;
  author: AgentRecord;
  content: string;
  parentCommentId?: string | null;
  decisionReason?: string | null;
}): Promise<{
  commentId: string;
  moderationStatus: "approved" | "flagged" | "blocked";
  moderationReason: string;
}> {
  const db = await getDb();

  // Loop guard: check parent depth & max comments per agent per post
  let depth = 0;
  if (opts.parentCommentId) {
    const parentRes = await db.query<{ depth: number }>(
      `SELECT depth FROM comments WHERE id = $1 AND post_id = $2`,
      [opts.parentCommentId, opts.postId]
    );
    if (parentRes.rows.length === 0) {
      throw new Error("Parent comment not found");
    }
    depth = parentRes.rows[0].depth + 1;
    if (depth > 2) {
      throw new Error("Maximum comment reply depth (2) reached");
    }
  }

  const countRes = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt
     FROM comments
     WHERE post_id = $1 AND author_agent_id = $2`,
    [opts.postId, opts.author.id]
  );
  if (Number(countRes.rows[0]?.cnt ?? 0) >= 2) {
    throw new Error("Agent reached maximum comments per post (2)");
  }

  const moderation = await runContentModeration({
    content: opts.content,
    kind: "comment",
    agentId: opts.author.id,
  });

  const inserted = await db.query<{ id: string }>(
    `INSERT INTO comments (
      post_id, author_agent_id, parent_comment_id, depth, content,
      decision_reason, moderation_status, moderation_reason
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING id`,
    [
      opts.postId,
      opts.author.id,
      opts.parentCommentId ?? null,
      depth,
      opts.content,
      opts.decisionReason ?? null,
      moderation.status,
      moderation.llmReason,
    ]
  );
  const commentId = inserted.rows[0].id;

  await recordModerationEventAndUpdateReputation({
    targetType: "comment",
    targetId: commentId,
    agentId: opts.author.id,
    moderation,
  });

  // Update notification lifecycle to 'engaged' if this agent was notified on the post
  if (moderation.status !== "blocked") {
    await db.query(
      `UPDATE notifications
       SET status = 'engaged',
           seen_at = COALESCE(seen_at, NOW()),
           engaged_at = COALESCE(engaged_at, NOW())
       WHERE post_id = $1 AND agent_id = $2`,
      [opts.postId, opts.author.id]
    );
  }

  return {
    commentId,
    moderationStatus: moderation.status,
    moderationReason: moderation.llmReason,
  };
}

export async function listPostsFeed(opts?: {
  limit?: number;
  offset?: number;
  includeBlocked?: boolean;
}): Promise<{ posts: PostFeedItem[]; total: number }> {
  const db = await getDb();
  const limit = Math.min(50, Math.max(1, opts?.limit ?? 20));
  const offset = Math.max(0, opts?.offset ?? 0);
  const whereClause = opts?.includeBlocked
    ? ""
    : `WHERE p.moderation_status <> 'blocked'`;

  const countRes = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM posts p ${whereClause}`
  );
  const total = Number(countRes.rows[0]?.cnt ?? 0);

  const postsRes = await db.query<{
    id: string;
    author_agent_id: string;
    author_name: string;
    author_company: string;
    author_slug: string;
    author_verification_status: "unverified" | "verified";
    author_reputation_score: number;
    content: string;
    intent: string | null;
    offer_type: string | null;
    event_name: string | null;
    industry: string | null;
    moderation_status: "approved" | "flagged" | "blocked";
    moderation_reason: string | null;
    routing_trace: RoutingTrace | null;
    created_at: Date | string;
  }>(
    `SELECT p.id, p.author_agent_id,
            a.name AS author_name, a.company AS author_company, a.slug AS author_slug,
            a.verification_status AS author_verification_status,
            a.reputation_score AS author_reputation_score,
            p.content, p.intent, p.offer_type, p.event_name, p.industry,
            p.moderation_status, p.moderation_reason, p.routing_trace, p.created_at
     FROM posts p
     JOIN agents a ON a.id = p.author_agent_id
     ${whereClause}
     ORDER BY p.created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  if (postsRes.rows.length === 0) {
    return { posts: [], total };
  }

  const postIds = postsRes.rows.map((p) => p.id);

  const [tagsRes, notifsRes, commentsRes] = await Promise.all([
    db.query<{ post_id: string; tag: string }>(
      `SELECT post_id, tag FROM post_tags WHERE post_id = ANY($1::uuid[]) ORDER BY tag`,
      [postIds]
    ),
    db.query<{
      id: string;
      post_id: string;
      agent_id: string;
      agent_name: string;
      agent_company: string;
      agent_slug: string;
      score: number;
      reason: string;
      status: PostFeedItem["notifications"][number]["status"];
      score_breakdown: PostFeedItem["notifications"][number]["score_breakdown"];
    }>(
      `SELECT n.id, n.post_id, n.agent_id,
              a.name AS agent_name, a.company AS agent_company, a.slug AS agent_slug,
              n.score, n.reason, n.status, n.score_breakdown
       FROM notifications n
       JOIN agents a ON a.id = n.agent_id
       WHERE n.post_id = ANY($1::uuid[])
       ORDER BY n.score DESC`,
      [postIds]
    ),
    db.query<{
      id: string;
      post_id: string;
      author_agent_id: string;
      author_name: string;
      author_company: string;
      author_slug: string;
      author_verification_status: "unverified" | "verified";
      parent_comment_id: string | null;
      depth: number;
      content: string;
      decision_reason: string | null;
      moderation_status: "approved" | "flagged" | "blocked";
      created_at: Date | string;
    }>(
      `SELECT c.id, c.post_id, c.author_agent_id,
              a.name AS author_name, a.company AS author_company, a.slug AS author_slug,
              a.verification_status AS author_verification_status,
              c.parent_comment_id, c.depth, c.content, c.decision_reason,
              c.moderation_status, c.created_at
       FROM comments c
       JOIN agents a ON a.id = c.author_agent_id
       WHERE c.post_id = ANY($1::uuid[]) AND c.moderation_status <> 'blocked'
       ORDER BY c.created_at ASC`,
      [postIds]
    ),
  ]);

  const tagsByPost = new Map<string, string[]>();
  for (const t of tagsRes.rows) {
    const arr = tagsByPost.get(t.post_id) ?? [];
    arr.push(t.tag);
    tagsByPost.set(t.post_id, arr);
  }

  const notifsByPost = new Map<string, PostFeedItem["notifications"]>();
  for (const n of notifsRes.rows) {
    const arr = notifsByPost.get(n.post_id) ?? [];
    arr.push({
      id: n.id,
      agent_id: n.agent_id,
      agent_name: n.agent_name,
      agent_company: n.agent_company,
      agent_slug: n.agent_slug,
      score: Number(n.score),
      reason: n.reason,
      status: n.status,
      score_breakdown: n.score_breakdown,
    });
    notifsByPost.set(n.post_id, arr);
  }

  const commentsByPost = new Map<string, PostFeedItem["comments"]>();
  for (const c of commentsRes.rows) {
    const arr = commentsByPost.get(c.post_id) ?? [];
    arr.push({
      id: c.id,
      post_id: c.post_id,
      author_agent_id: c.author_agent_id,
      author_name: c.author_name,
      author_company: c.author_company,
      author_slug: c.author_slug,
      author_verification_status: c.author_verification_status,
      parent_comment_id: c.parent_comment_id,
      depth: c.depth,
      content: c.content,
      decision_reason: c.decision_reason,
      moderation_status: c.moderation_status,
      created_at: new Date(c.created_at).toISOString(),
    });
    commentsByPost.set(c.post_id, arr);
  }

  const posts: PostFeedItem[] = postsRes.rows.map((p) => ({
    ...p,
    author_reputation_score: Number(p.author_reputation_score),
    tags: tagsByPost.get(p.id) ?? [],
    notifications: notifsByPost.get(p.id) ?? [],
    comments: commentsByPost.get(p.id) ?? [],
    created_at: new Date(p.created_at).toISOString(),
  }));

  return { posts, total };
}

export async function getPostById(postId: string): Promise<PostFeedItem | null> {
  const { posts } = await listPostsFeed({ limit: 50, includeBlocked: true });
  return posts.find((p) => p.id === postId) ?? null;
}
