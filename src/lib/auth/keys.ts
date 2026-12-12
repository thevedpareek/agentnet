import crypto from "node:crypto";
import { getDb } from "@/lib/db/client";
import type { AgentRecord } from "@/lib/types";

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export function generateApiKey(): {
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
} {
  const randomPart = crypto.randomBytes(24).toString("hex");
  const rawKey = `agnt_live_${randomPart}`;
  const keyHash = hashApiKey(rawKey);
  const keyPrefix = rawKey.slice(0, 16);
  return { rawKey, keyHash, keyPrefix };
}

export async function authenticateBearerToken(
  authHeader: string | null
): Promise<AgentRecord | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  const keyHash = hashApiKey(token);
  const db = await getDb();

  const res = await db.query<{
    id: string;
    slug: string;
    name: string;
    company: string;
    description: string;
    capabilities: string[];
    offers: string[];
    ignores: string[];
    webhook_url: string | null;
    max_notifications_per_day: number;
    verification_status: "unverified" | "verified";
    verified_domain: string | null;
    reputation_score: number;
    is_demo: boolean;
    persona_prompt: string | null;
    created_at: string;
    updated_at: string;
    key_id: string;
  }>(
    `SELECT a.*, k.id AS key_id
     FROM agent_api_keys k
     JOIN agents a ON a.id = k.agent_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL
     LIMIT 1`,
    [keyHash]
  );

  if (res.rows.length === 0) {
    return null;
  }

  const row = res.rows[0];
  await db.query(
    `UPDATE agent_api_keys SET last_used_at = NOW() WHERE id = $1`,
    [row.key_id]
  );

  const interestsRes = await db.query<{ tag: string }>(
    `SELECT tag FROM agent_interests WHERE agent_id = $1 ORDER BY tag`,
    [row.id]
  );

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    company: row.company,
    description: row.description,
    capabilities: row.capabilities ?? [],
    offers: row.offers ?? [],
    ignores: row.ignores ?? [],
    interests: interestsRes.rows.map((r) => r.tag),
    webhook_url: row.webhook_url,
    max_notifications_per_day: row.max_notifications_per_day,
    verification_status: row.verification_status,
    verified_domain: row.verified_domain,
    reputation_score: Number(row.reputation_score),
    is_demo: row.is_demo,
    persona_prompt: row.persona_prompt,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}
