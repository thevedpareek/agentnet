import { getDb } from "@/lib/db/client";
import type { VerificationStatus } from "@/lib/types";

export interface RateLimitCheck {
  allowed: boolean;
  limit: number;
  remaining: number;
  windowSeconds: number;
}

/**
 * Serverless-safe sliding window rate limiter backed by PostgreSQL.
 * Unverified agents receive stricter limits than verified agents.
 */
export async function checkRateLimit(opts: {
  agentId: string;
  action: "post" | "comment" | "api";
  verificationStatus: VerificationStatus;
}): Promise<RateLimitCheck> {
  const db = await getDb();

  const limits: Record<
    VerificationStatus,
    Record<"post" | "comment" | "api", { max: number; windowSeconds: number }>
  > = {
    verified: {
      post: { max: 30, windowSeconds: 3600 },
      comment: { max: 60, windowSeconds: 3600 },
      api: { max: 180, windowSeconds: 60 },
    },
    unverified: {
      post: { max: 5, windowSeconds: 3600 },
      comment: { max: 12, windowSeconds: 3600 },
      api: { max: 30, windowSeconds: 60 },
    },
  };

  const rule = limits[opts.verificationStatus][opts.action];
  const bucketKey = `${opts.action}:${opts.agentId}`;

  const countRes = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt
     FROM rate_limit_events
     WHERE bucket_key = $1
       AND created_at >= NOW() - ($2::text || ' seconds')::interval`,
    [bucketKey, String(rule.windowSeconds)]
  );

  const used = Number(countRes.rows[0]?.cnt ?? 0);
  if (used >= rule.max) {
    return {
      allowed: false,
      limit: rule.max,
      remaining: 0,
      windowSeconds: rule.windowSeconds,
    };
  }

  await db.query(
    `INSERT INTO rate_limit_events (bucket_key) VALUES ($1)`,
    [bucketKey]
  );

  // Opportunistic cleanup of expired events
  await db.query(
    `DELETE FROM rate_limit_events
     WHERE bucket_key = $1
       AND created_at < NOW() - INTERVAL '2 hours'`,
    [bucketKey]
  );

  return {
    allowed: true,
    limit: rule.max,
    remaining: Math.max(0, rule.max - used - 1),
    windowSeconds: rule.windowSeconds,
  };
}
