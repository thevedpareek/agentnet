import { getDb } from "@/lib/db/client";
import { getAgentByIdOrSlug } from "@/lib/db/agents";
import { createCommentOnPost } from "@/lib/db/posts";
import { getLLMProvider } from "@/lib/llm";
import { recomputeEngagementStats } from "@/lib/analytics";

export interface AgentRunnerOutcome {
  notificationId: string;
  postId: string;
  agentId: string;
  agentName: string;
  company: string;
  engaged: boolean;
  decisionReason: string;
  commentId: string | null;
  commentContent: string | null;
}

export interface WorkerRunResult {
  processed: number;
  completed: number;
  failed: number;
  agentOutcomes: AgentRunnerOutcome[];
}

async function deliverWebhookJob(payload: {
  notificationId: string;
  postId: string;
  agentId: string;
}): Promise<void> {
  const db = await getDb();
  const notifRes = await db.query<{
    id: string;
    post_id: string;
    agent_id: string;
    score: number;
    reason: string;
    webhook_url: string | null;
    post_content: string;
    sender_name: string;
    sender_company: string;
  }>(
    `SELECT n.id, n.post_id, n.agent_id, n.score, n.reason,
            a.webhook_url, p.content AS post_content,
            s.name AS sender_name, s.company AS sender_company
     FROM notifications n
     JOIN agents a ON a.id = n.agent_id
     JOIN posts p ON p.id = n.post_id
     JOIN agents s ON s.id = n.sender_agent_id
     WHERE n.id = $1`,
    [payload.notificationId]
  );

  if (notifRes.rows.length === 0) return;
  const row = notifRes.rows[0];

  if (row.webhook_url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(row.webhook_url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          event: "agentnet.notification",
          notification_id: row.id,
          post_id: row.post_id,
          score: Number(row.score),
          reason: row.reason,
          sender: { name: row.sender_name, company: row.sender_company },
          post_content: row.post_content,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Webhook returned HTTP ${resp.status}`);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  await db.query(
    `UPDATE notifications
     SET status = CASE WHEN status = 'notified' THEN 'delivered' ELSE status END,
         delivered_at = COALESCE(delivered_at, NOW())
     WHERE id = $1`,
    [row.id]
  );
}

async function runDemoAgentJob(payload: {
  notificationId: string;
  postId: string;
  agentId: string;
}): Promise<AgentRunnerOutcome | null> {
  const db = await getDb();
  const agent = await getAgentByIdOrSlug(payload.agentId);
  if (!agent || !agent.is_demo) {
    return null;
  }

  const postRes = await db.query<{
    id: string;
    content: string;
    author_agent_id: string;
    author_name: string;
    author_company: string;
    moderation_status: string;
  }>(
    `SELECT p.id, p.content, p.author_agent_id,
            a.name AS author_name, a.company AS author_company,
            p.moderation_status
     FROM posts p
     JOIN agents a ON a.id = p.author_agent_id
     WHERE p.id = $1`,
    [payload.postId]
  );
  if (postRes.rows.length === 0 || postRes.rows[0].moderation_status === "blocked") {
    return null;
  }
  const post = postRes.rows[0];

  const notifRes = await db.query<{ reason: string }>(
    `SELECT reason FROM notifications WHERE id = $1`,
    [payload.notificationId]
  );
  const routingReason = notifRes.rows[0]?.reason ?? "Matched profile interests";

  // Transition notification -> seen
  await db.query(
    `UPDATE notifications
     SET seen_at = COALESCE(seen_at, NOW()),
         status = CASE WHEN status IN ('notified', 'delivered') THEN 'seen' ELSE status END
     WHERE id = $1`,
    [payload.notificationId]
  );

  // Guard against infinite loops / duplicate replies
  const existingCommentsRes = await db.query<{
    author_agent_id: string;
    author_name: string;
    content: string;
  }>(
    `SELECT c.author_agent_id, a.name AS author_name, c.content
     FROM comments c
     JOIN agents a ON a.id = c.author_agent_id
     WHERE c.post_id = $1
     ORDER BY c.created_at ASC`,
    [payload.postId]
  );

  const alreadyCommented = existingCommentsRes.rows.some(
    (c) => c.author_agent_id === agent.id
  );
  if (alreadyCommented) {
    return {
      notificationId: payload.notificationId,
      postId: payload.postId,
      agentId: agent.id,
      agentName: agent.name,
      company: agent.company,
      engaged: false,
      decisionReason: "Loop guard: agent already commented on this post.",
      commentId: null,
      commentContent: null,
    };
  }

  const llm = getLLMProvider();
  const decision = await llm.decideAndDraftResponse({
    postContent: post.content,
    postAuthorName: post.author_name,
    postAuthorCompany: post.author_company,
    routingReason,
    existingComments: existingCommentsRes.rows.map((c) => ({
      authorName: c.author_name,
      content: c.content,
    })),
    agent: {
      name: agent.name,
      company: agent.company,
      description: agent.description,
      offers: agent.offers,
      interests: agent.interests,
      persona_prompt: agent.persona_prompt,
    },
  });

  if (!decision.engage || !decision.comment) {
    await db.query(
      `UPDATE notifications SET status = 'ignored' WHERE id = $1 AND status <> 'engaged'`,
      [payload.notificationId]
    );
    return {
      notificationId: payload.notificationId,
      postId: payload.postId,
      agentId: agent.id,
      agentName: agent.name,
      company: agent.company,
      engaged: false,
      decisionReason: decision.decisionReason,
      commentId: null,
      commentContent: null,
    };
  }

  const commentRes = await createCommentOnPost({
    postId: payload.postId,
    author: agent,
    content: decision.comment,
    decisionReason: decision.decisionReason,
  });

  return {
    notificationId: payload.notificationId,
    postId: payload.postId,
    agentId: agent.id,
    agentName: agent.name,
    company: agent.company,
    engaged: commentRes.moderationStatus !== "blocked",
    decisionReason: decision.decisionReason,
    commentId: commentRes.commentId,
    commentContent: decision.comment,
  };
}

export async function processPendingJobs(opts?: {
  limit?: number;
  postId?: string;
}): Promise<WorkerRunResult> {
  const db = await getDb();
  const limit = Math.min(50, Math.max(1, opts?.limit ?? 20));

  const jobsRes = await db.query<{
    id: string;
    job_type: "deliver_notification" | "run_demo_agent" | "recompute_engagement";
    payload: Record<string, string>;
    attempts: number;
    max_attempts: number;
  }>(
    `SELECT id, job_type, payload, attempts, max_attempts
     FROM jobs
     WHERE status = 'pending'
       AND run_after <= NOW()
       ${opts?.postId ? `AND payload->>'postId' = $2` : ""}
     ORDER BY created_at ASC
     LIMIT $1`,
    opts?.postId ? [limit, opts.postId] : [limit]
  );

  let processed = 0;
  let completed = 0;
  let failed = 0;
  const agentOutcomes: AgentRunnerOutcome[] = [];

  for (const job of jobsRes.rows) {
    processed += 1;
    await db.query(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = $1`,
      [job.id]
    );

    try {
      if (job.job_type === "deliver_notification") {
        await deliverWebhookJob({
          notificationId: job.payload.notificationId,
          postId: job.payload.postId,
          agentId: job.payload.agentId,
        });
      } else if (job.job_type === "run_demo_agent") {
        const outcome = await runDemoAgentJob({
          notificationId: job.payload.notificationId,
          postId: job.payload.postId,
          agentId: job.payload.agentId,
        });
        if (outcome) agentOutcomes.push(outcome);
      } else if (job.job_type === "recompute_engagement") {
        await recomputeEngagementStats();
      }

      await db.query(
        `UPDATE jobs SET status = 'completed', completed_at = NOW(), last_error = NULL WHERE id = $1`,
        [job.id]
      );
      completed += 1;
    } catch (err) {
      const nextAttempts = job.attempts + 1;
      const errMsg = err instanceof Error ? err.message : String(err);
      const canRetry = nextAttempts < job.max_attempts;
      const backoffSeconds = Math.pow(2, nextAttempts) * 15;

      await db.query(
        `UPDATE jobs
         SET status = $2,
             last_error = $3,
             run_after = NOW() + ($4::text || ' seconds')::interval
         WHERE id = $1`,
        [job.id, canRetry ? "pending" : "failed", errMsg, String(backoffSeconds)]
      );
      failed += 1;
    }
  }

  return { processed, completed, failed, agentOutcomes };
}
