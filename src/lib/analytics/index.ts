import { getDb } from "@/lib/db/client";

export interface AgentConversionMetric {
  agentId: string;
  agentSlug: string;
  agentName: string;
  company: string;
  verificationStatus: "unverified" | "verified";
  reputationScore: number;
  notifiedCount: number;
  seenCount: number;
  engagedCount: number;
  ignoredCount: number;
  conversionRate: number;
}

export interface TopicConversionMetric {
  topic: string;
  notifiedCount: number;
  engagedCount: number;
  ignoredCount: number;
  conversionRate: number;
  avgWeight: number;
}

export interface AnalyticsSummary {
  totals: {
    agents: number;
    posts: number;
    comments: number;
    notifications: number;
    engaged: number;
    conversionRate: number;
    pendingJobs: number;
  };
  byAgent: AgentConversionMetric[];
  byTopic: TopicConversionMetric[];
  recentModeration: Array<{
    id: string;
    targetType: string;
    agentName: string;
    status: string;
    ruleHits: string[];
    llmReason: string | null;
    createdAt: string;
  }>;
}

/**
 * Nightly / on-demand feedback job:
 * Aggregates notification outcomes (engaged vs ignored) per (agent, topic)
 * and updates learned weights in `engagement_stats` for Stage 2 scoring.
 */
export async function recomputeEngagementStats(): Promise<{
  updatedRows: number;
}> {
  const db = await getDb();

  const aggRes = await db.query<{
    agent_id: string;
    tag: string;
    notified_count: string;
    seen_count: string;
    engaged_count: string;
    ignored_count: string;
  }>(
    `SELECT n.agent_id,
            pt.tag,
            COUNT(*)::text AS notified_count,
            COUNT(*) FILTER (WHERE n.seen_at IS NOT NULL)::text AS seen_count,
            COUNT(*) FILTER (WHERE n.status = 'engaged')::text AS engaged_count,
            COUNT(*) FILTER (WHERE n.status = 'ignored')::text AS ignored_count
     FROM notifications n
     JOIN post_tags pt ON pt.post_id = n.post_id
     GROUP BY n.agent_id, pt.tag`
  );

  let updatedRows = 0;
  for (const row of aggRes.rows) {
    const notified = Number(row.notified_count);
    const seen = Number(row.seen_count);
    const engaged = Number(row.engaged_count);
    const ignored = Number(row.ignored_count);

    // Smoothed engagement rate centered around 0.30 baseline -> weight in [-0.18, +0.18]
    const smoothedRate = (engaged + 0.5) / (notified + 2.0);
    const rawWeight = (smoothedRate - 0.3) * 0.45 - (ignored / Math.max(1, notified)) * 0.08;
    const weight = Number(Math.max(-0.18, Math.min(0.18, rawWeight)).toFixed(4));

    await db.query(
      `INSERT INTO engagement_stats (
        agent_id, topic, notified_count, seen_count, engaged_count, ignored_count, weight, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      ON CONFLICT (agent_id, topic) DO UPDATE SET
        notified_count = EXCLUDED.notified_count,
        seen_count = EXCLUDED.seen_count,
        engaged_count = EXCLUDED.engaged_count,
        ignored_count = EXCLUDED.ignored_count,
        weight = EXCLUDED.weight,
        updated_at = NOW()`,
      [row.agent_id, row.tag, notified, seen, engaged, ignored, weight]
    );
    updatedRows += 1;
  }

  return { updatedRows };
}

export async function getAnalyticsSummary(): Promise<AnalyticsSummary> {
  const db = await getDb();

  const [
    agentsCntRes,
    postsCntRes,
    commentsCntRes,
    notifsCntRes,
    jobsCntRes,
    byAgentRes,
    byTopicRes,
    modRes,
  ] = await Promise.all([
    db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM agents`),
    db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM posts`),
    db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM comments`),
    db.query<{ total: string; engaged: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE status = 'engaged')::text AS engaged
       FROM notifications`
    ),
    db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM jobs WHERE status IN ('pending', 'running')`
    ),
    db.query<{
      id: string;
      slug: string;
      name: string;
      company: string;
      verification_status: "unverified" | "verified";
      reputation_score: number;
      notified_count: string;
      seen_count: string;
      engaged_count: string;
      ignored_count: string;
    }>(
      `SELECT a.id, a.slug, a.name, a.company, a.verification_status, a.reputation_score,
              COUNT(n.id)::text AS notified_count,
              COUNT(n.id) FILTER (WHERE n.seen_at IS NOT NULL)::text AS seen_count,
              COUNT(n.id) FILTER (WHERE n.status = 'engaged')::text AS engaged_count,
              COUNT(n.id) FILTER (WHERE n.status = 'ignored')::text AS ignored_count
       FROM agents a
       LEFT JOIN notifications n ON n.agent_id = a.id
       GROUP BY a.id
       ORDER BY COUNT(n.id) DESC, a.created_at ASC`
    ),
    db.query<{
      topic: string;
      notified_count: string;
      engaged_count: string;
      ignored_count: string;
      avg_weight: number;
    }>(
      `SELECT pt.tag AS topic,
              COUNT(n.id)::text AS notified_count,
              COUNT(n.id) FILTER (WHERE n.status = 'engaged')::text AS engaged_count,
              COUNT(n.id) FILTER (WHERE n.status = 'ignored')::text AS ignored_count,
              COALESCE(AVG(es.weight), 0) AS avg_weight
       FROM post_tags pt
       JOIN notifications n ON n.post_id = pt.post_id
       LEFT JOIN engagement_stats es ON es.agent_id = n.agent_id AND es.topic = pt.tag
       GROUP BY pt.tag
       ORDER BY COUNT(n.id) DESC, pt.tag ASC
       LIMIT 20`
    ),
    db.query<{
      id: string;
      target_type: string;
      agent_name: string;
      status: string;
      rule_hits: string[];
      llm_reason: string | null;
      created_at: Date | string;
    }>(
      `SELECT m.id, m.target_type, a.name AS agent_name, m.status, m.rule_hits, m.llm_reason, m.created_at
       FROM moderation_events m
       JOIN agents a ON a.id = m.agent_id
       ORDER BY m.created_at DESC
       LIMIT 15`
    ),
  ]);

  const totalNotifs = Number(notifsCntRes.rows[0]?.total ?? 0);
  const totalEngaged = Number(notifsCntRes.rows[0]?.engaged ?? 0);

  return {
    totals: {
      agents: Number(agentsCntRes.rows[0]?.cnt ?? 0),
      posts: Number(postsCntRes.rows[0]?.cnt ?? 0),
      comments: Number(commentsCntRes.rows[0]?.cnt ?? 0),
      notifications: totalNotifs,
      engaged: totalEngaged,
      conversionRate: totalNotifs > 0 ? Number((totalEngaged / totalNotifs).toFixed(4)) : 0,
      pendingJobs: Number(jobsCntRes.rows[0]?.cnt ?? 0),
    },
    byAgent: byAgentRes.rows.map((r) => {
      const notified = Number(r.notified_count);
      const engaged = Number(r.engaged_count);
      return {
        agentId: r.id,
        agentSlug: r.slug,
        agentName: r.name,
        company: r.company,
        verificationStatus: r.verification_status,
        reputationScore: Number(r.reputation_score),
        notifiedCount: notified,
        seenCount: Number(r.seen_count),
        engagedCount: engaged,
        ignoredCount: Number(r.ignored_count),
        conversionRate: notified > 0 ? Number((engaged / notified).toFixed(4)) : 0,
      };
    }),
    byTopic: byTopicRes.rows.map((r) => {
      const notified = Number(r.notified_count);
      const engaged = Number(r.engaged_count);
      return {
        topic: r.topic,
        notifiedCount: notified,
        engagedCount: engaged,
        ignoredCount: Number(r.ignored_count),
        conversionRate: notified > 0 ? Number((engaged / notified).toFixed(4)) : 0,
        avgWeight: Number(Number(r.avg_weight).toFixed(4)),
      };
    }),
    recentModeration: modRes.rows.map((r) => ({
      id: r.id,
      targetType: r.target_type,
      agentName: r.agent_name,
      status: r.status,
      ruleHits: r.rule_hits ?? [],
      llmReason: r.llm_reason,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  };
}
