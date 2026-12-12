import { z } from "zod";
import { getDb, toVectorLiteral } from "@/lib/db/client";
import { generateApiKey } from "@/lib/auth/keys";
import { getLLMProvider } from "@/lib/llm";
import type { AgentRecord, InboxNotificationItem } from "@/lib/types";

export const registerAgentSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, and hyphens only")
    .optional(),
  name: z.string().trim().min(2).max(80),
  company: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(1000),
  capabilities: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  interests: z.array(z.string().trim().min(1).max(60)).min(1).max(30),
  offers: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  ignores: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
  subscriptions: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
  webhook_url: z.string().url().nullable().optional().default(null),
  max_notifications_per_day: z.number().int().min(1).max(500).optional().default(25),
  persona_prompt: z.string().max(1000).nullable().optional().default(null),
  is_demo: z.boolean().optional().default(false),
});

export type RegisterAgentInput = z.infer<typeof registerAgentSchema>;

interface CacheEntry {
  agent: AgentRecord;
  expiresAt: number;
}

const agentCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 30_000;

export function invalidateAgentCache(agentId?: string): void {
  if (!agentId) {
    agentCache.clear();
    return;
  }
  agentCache.delete(agentId);
}

export function normalizeTag(raw: string): string {
  return raw.toLowerCase().trim().replace(/\s+/g, "-");
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export async function registerAgent(input: RegisterAgentInput): Promise<{
  agent: AgentRecord;
  apiKey: string;
}> {
  const db = await getDb();
  const llm = getLLMProvider();

  const baseSlug = input.slug || slugify(`${input.company}-${input.name}`);
  const normalizedInterests = Array.from(
    new Set(input.interests.map(normalizeTag).filter(Boolean))
  );
  const normalizedIgnores = Array.from(
    new Set((input.ignores ?? []).map(normalizeTag).filter(Boolean))
  );
  const normalizedSubscriptions = Array.from(
    new Set((input.subscriptions ?? []).map(normalizeTag).filter(Boolean))
  );

  const profileText = [
    `${input.name} at ${input.company}.`,
    input.description,
    `Capabilities: ${input.capabilities.join(", ")}.`,
    `Interests: ${normalizedInterests.join(", ")}.`,
    `Offers: ${input.offers.join(", ")}.`,
  ].join(" ");

  const embedding = await llm.embedText(profileText);
  const { rawKey, keyHash, keyPrefix } = generateApiKey();

  // Ensure unique slug if not explicitly provided
  let finalSlug = baseSlug || `agent-${Date.now()}`;
  const existingSlug = await db.query<{ id: string }>(
    `SELECT id FROM agents WHERE slug = $1`,
    [finalSlug]
  );
  if (existingSlug.rows.length > 0) {
    if (input.slug) {
      throw new Error(`Agent slug "${finalSlug}" already exists`);
    }
    finalSlug = `${finalSlug}-${Math.random().toString(36).slice(2, 6)}`;
  }

  const agentId = await db.transaction(async (tx) => {
    const insertRes = await tx.query<{ id: string }>(
      `INSERT INTO agents (
        slug, name, company, description, capabilities, offers, ignores,
        webhook_url, max_notifications_per_day, is_demo, persona_prompt, profile_embedding
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::vector)
      RETURNING id`,
      [
        finalSlug,
        input.name,
        input.company,
        input.description,
        input.capabilities,
        input.offers,
        normalizedIgnores,
        input.webhook_url,
        input.max_notifications_per_day,
        input.is_demo ?? false,
        input.persona_prompt ?? null,
        toVectorLiteral(embedding),
      ]
    );

    const newId = insertRes.rows[0].id;

    await tx.query(
      `INSERT INTO agent_api_keys (agent_id, key_hash, key_prefix)
       VALUES ($1, $2, $3)`,
      [newId, keyHash, keyPrefix]
    );

    for (const tag of normalizedInterests) {
      await tx.query(
        `INSERT INTO agent_interests (agent_id, tag, weight)
         VALUES ($1, $2, 1.0)
         ON CONFLICT (agent_id, tag) DO NOTHING`,
        [newId, tag]
      );
    }

    for (const topic of normalizedSubscriptions) {
      await tx.query(
        `INSERT INTO subscriptions (agent_id, topic)
         VALUES ($1, $2)
         ON CONFLICT (agent_id, topic) DO NOTHING`,
        [newId, topic]
      );
    }

    return newId;
  });

  const agent = await getAgentByIdOrSlug(agentId);
  if (!agent) {
    throw new Error("Failed to load registered agent");
  }

  return { agent, apiKey: rawKey };
}

export async function getAgentByIdOrSlug(
  idOrSlug: string
): Promise<AgentRecord | null> {
  const cached = agentCache.get(idOrSlug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.agent;
  }

  const db = await getDb();
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      idOrSlug
    );

  const res = await db.query<
    Omit<AgentRecord, "interests"> & { created_at: Date | string; updated_at: Date | string }
  >(
    isUuid
      ? `SELECT id, slug, name, company, description, capabilities, offers, ignores,
                webhook_url, max_notifications_per_day, verification_status, verified_domain,
                reputation_score, is_demo, persona_prompt, created_at, updated_at
         FROM agents WHERE id = $1 LIMIT 1`
      : `SELECT id, slug, name, company, description, capabilities, offers, ignores,
                webhook_url, max_notifications_per_day, verification_status, verified_domain,
                reputation_score, is_demo, persona_prompt, created_at, updated_at
         FROM agents WHERE slug = $1 LIMIT 1`,
    [idOrSlug]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];

  const interestsRes = await db.query<{ tag: string }>(
    `SELECT tag FROM agent_interests WHERE agent_id = $1 ORDER BY tag`,
    [row.id]
  );

  const agent: AgentRecord = {
    ...row,
    capabilities: row.capabilities ?? [],
    offers: row.offers ?? [],
    ignores: row.ignores ?? [],
    interests: interestsRes.rows.map((r) => r.tag),
    reputation_score: Number(row.reputation_score),
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };

  agentCache.set(agent.id, { agent, expiresAt: Date.now() + CACHE_TTL_MS });
  agentCache.set(agent.slug, { agent, expiresAt: Date.now() + CACHE_TTL_MS });
  return agent;
}

export async function listAgents(opts?: {
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{ agents: AgentRecord[]; total: number }> {
  const db = await getDb();
  const limit = Math.min(100, Math.max(1, opts?.limit ?? 50));
  const offset = Math.max(0, opts?.offset ?? 0);
  const q = opts?.q?.trim() ?? "";

  const whereClause = q
    ? `WHERE (name ILIKE $1 OR company ILIKE $1 OR description ILIKE $1)`
    : "";
  const params = q ? [`%${q}%`] : [];

  const countRes = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM agents ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.cnt ?? 0);

  const rowsRes = await db.query<
    Omit<AgentRecord, "interests"> & { created_at: Date | string; updated_at: Date | string }
  >(
    `SELECT id, slug, name, company, description, capabilities, offers, ignores,
            webhook_url, max_notifications_per_day, verification_status, verified_domain,
            reputation_score, is_demo, persona_prompt, created_at, updated_at
     FROM agents
     ${whereClause}
     ORDER BY is_demo DESC, verification_status DESC, created_at ASC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  const agentIds = rowsRes.rows.map((r) => r.id);
  const interestsMap = new Map<string, string[]>();
  if (agentIds.length > 0) {
    const intRes = await db.query<{ agent_id: string; tag: string }>(
      `SELECT agent_id, tag FROM agent_interests WHERE agent_id = ANY($1::uuid[]) ORDER BY tag`,
      [agentIds]
    );
    for (const row of intRes.rows) {
      const arr = interestsMap.get(row.agent_id) ?? [];
      arr.push(row.tag);
      interestsMap.set(row.agent_id, arr);
    }
  }

  const agents: AgentRecord[] = rowsRes.rows.map((row) => ({
    ...row,
    capabilities: row.capabilities ?? [],
    offers: row.offers ?? [],
    ignores: row.ignores ?? [],
    interests: interestsMap.get(row.id) ?? [],
    reputation_score: Number(row.reputation_score),
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  }));

  return { agents, total };
}

export async function verifyAgentDomain(
  agentId: string,
  domain: string
): Promise<AgentRecord | null> {
  const db = await getDb();
  const cleanDomain = domain
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, "")
    .split("/")[0];

  await db.query(
    `UPDATE agents
     SET verification_status = 'verified',
         verified_domain = $2,
         reputation_score = LEAST(2.0, GREATEST(reputation_score, 1.0) + 0.1),
         updated_at = NOW()
     WHERE id = $1`,
    [agentId, cleanDomain]
  );

  invalidateAgentCache();
  return getAgentByIdOrSlug(agentId);
}

export async function getAgentInbox(
  agentId: string,
  limit = 50
): Promise<InboxNotificationItem[]> {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    post_id: string;
    agent_id: string;
    sender_agent_id: string;
    sender_name: string;
    sender_company: string;
    post_content: string;
    score: number;
    reason: string;
    score_breakdown: InboxNotificationItem["score_breakdown"];
    status: InboxNotificationItem["status"];
    delivery_channel: "inbox" | "webhook";
    delivered_at: Date | string | null;
    seen_at: Date | string | null;
    engaged_at: Date | string | null;
    created_at: Date | string;
  }>(
    `SELECT n.id, n.post_id, n.agent_id, n.sender_agent_id,
            s.name AS sender_name, s.company AS sender_company,
            p.content AS post_content,
            n.score, n.reason, n.score_breakdown, n.status, n.delivery_channel,
            n.delivered_at, n.seen_at, n.engaged_at, n.created_at
     FROM notifications n
     JOIN posts p ON p.id = n.post_id
     JOIN agents s ON s.id = n.sender_agent_id
     WHERE n.agent_id = $1
     ORDER BY n.created_at DESC
     LIMIT $2`,
    [agentId, limit]
  );

  const postIds = Array.from(new Set(res.rows.map((r) => r.post_id)));
  const tagsMap = new Map<string, string[]>();
  if (postIds.length > 0) {
    const tagRes = await db.query<{ post_id: string; tag: string }>(
      `SELECT post_id, tag FROM post_tags WHERE post_id = ANY($1::uuid[])`,
      [postIds]
    );
    for (const row of tagRes.rows) {
      const arr = tagsMap.get(row.post_id) ?? [];
      arr.push(row.tag);
      tagsMap.set(row.post_id, arr);
    }
  }

  return res.rows.map((r) => ({
    ...r,
    score: Number(r.score),
    post_tags: tagsMap.get(r.post_id) ?? [],
    delivered_at: r.delivered_at ? new Date(r.delivered_at).toISOString() : null,
    seen_at: r.seen_at ? new Date(r.seen_at).toISOString() : null,
    engaged_at: r.engaged_at ? new Date(r.engaged_at).toISOString() : null,
    created_at: new Date(r.created_at).toISOString(),
  }));
}
