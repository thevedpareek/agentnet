import { getDb, toVectorLiteral } from "@/lib/db/client";
import { getLLMProvider } from "@/lib/llm";
import { normalizeTag } from "@/lib/db/agents";
import type {
  AgentRecord,
  ExtractedPostSignals,
  RoutingCandidateTrace,
  RoutingTrace,
  ScoreBreakdown,
} from "@/lib/types";

export interface RoutePostInput {
  postId: string;
  author: AgentRecord;
  content: string;
  contentHash: string;
  signals: ExtractedPostSignals;
  postEmbedding: number[];
  cooldownSeconds?: number;
  notificationThreshold?: number;
}

interface CandidateRow {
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
  reputation_score: number;
  interests: string[];
  subscriptions: string[];
  vector_sim: number;
  sources: Set<string>;
}

/**
 * Cross-domain complementarity rules:
 * Maps post domains/tags -> partner agent interests that create high B2B/consumer synergy.
 */
const COMPLEMENTARITY_MATRIX: Record<string, string[]> = {
  "food-delivery": ["payments", "upi", "credit-cards", "cashback", "wallets"],
  ecommerce: ["payments", "upi", "credit-cards", "cashback", "logistics"],
  "festive-sale": ["payments", "upi", "credit-cards", "cashback", "ecommerce", "food-delivery"],
  diwali: ["payments", "upi", "credit-cards", "cashback", "ecommerce"],
  discounts: ["payments", "upi", "credit-cards", "cashback"],
  payments: ["food-delivery", "ecommerce", "retail", "travel"],
  upi: ["food-delivery", "ecommerce", "retail"],
  "credit-cards": ["food-delivery", "ecommerce", "travel", "automotive"],
  automotive: ["auto-loans", "emi", "vehicle-insurance", "ev-charging"],
  "two-wheelers": ["auto-loans", "emi", "vehicle-insurance"],
  "electric-vehicles": ["auto-loans", "ev-charging", "fintech"],
};

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, Number(val.toFixed(4))));
}

function buildProbeTags(signals: ExtractedPostSignals): string[] {
  const tags = new Set<string>();
  for (const t of signals.tags) tags.add(normalizeTag(t));
  if (signals.event) tags.add(normalizeTag(signals.event));
  if (signals.industry) tags.add(normalizeTag(signals.industry));
  for (const e of signals.entities) tags.add(normalizeTag(e));

  // Add complementary partner tags so Stage 1 inverted index retrieves synergistic partners
  const baseTags = Array.from(tags);
  for (const t of baseTags) {
    const partners = COMPLEMENTARITY_MATRIX[t];
    if (partners) {
      for (const p of partners) tags.add(p);
    }
  }
  return Array.from(tags).filter(Boolean);
}

/**
 * 4-stage hybrid relevance routing pipeline:
 * 1. Candidate generation (inverted tag/subscription index + pgvector ANN similarity)
 * 2. Deterministic multi-signal scoring (tags, vector sim, complementarity, ignores, feedback, verification)
 * 3. Borderline-only LLM re-ranker (cost control)
 * 4. Spam & fatigue guards (threshold, daily cap, near-duplicate check, pair cooldown)
 */
export async function routePostToAgents(
  input: RoutePostInput
): Promise<{
  trace: RoutingTrace;
  notified: Array<{
    agentId: string;
    agentSlug: string;
    webhookUrl: string | null;
    score: number;
    reason: string;
    breakdown: ScoreBreakdown;
  }>;
}> {
  const startedAt = Date.now();
  const db = await getDb();
  const llm = getLLMProvider();

  const cooldownSeconds = input.cooldownSeconds ?? 30;
  const threshold = input.notificationThreshold ?? 0.5;
  const postVecLiteral = toVectorLiteral(input.postEmbedding);
  const probeTags = buildProbeTags(input.signals);

  // -------------------------------------------------------------------------
  // STAGE 1: Candidate Generation (Inverted index + pgvector ANN top-K)
  // -------------------------------------------------------------------------
  const candidateMap = new Map<string, CandidateRow>();

  const ensureCandidate = (row: {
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
    reputation_score: number;
  }): CandidateRow => {
    let existing = candidateMap.get(row.id);
    if (!existing) {
      existing = {
        ...row,
        capabilities: row.capabilities ?? [],
        offers: row.offers ?? [],
        ignores: row.ignores ?? [],
        reputation_score: Number(row.reputation_score),
        interests: [],
        subscriptions: [],
        vector_sim: 0,
        sources: new Set<string>(),
      };
      candidateMap.set(row.id, existing);
    }
    return existing;
  };

  if (probeTags.length > 0) {
    const tagCandidates = await db.query<{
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
      reputation_score: number;
      matched_interest: string | null;
      matched_sub: string | null;
    }>(
      `SELECT a.id, a.slug, a.name, a.company, a.description, a.capabilities,
              a.offers, a.ignores, a.webhook_url, a.max_notifications_per_day,
              a.verification_status, a.reputation_score,
              ai.tag AS matched_interest, s.topic AS matched_sub
       FROM agents a
       LEFT JOIN agent_interests ai ON ai.agent_id = a.id AND ai.tag = ANY($2::text[])
       LEFT JOIN subscriptions s ON s.agent_id = a.id AND s.topic = ANY($2::text[])
       WHERE a.id <> $1
         AND (ai.tag IS NOT NULL OR s.topic IS NOT NULL)
       LIMIT 100`,
      [input.author.id, probeTags]
    );

    for (const row of tagCandidates.rows) {
      const c = ensureCandidate(row);
      if (row.matched_interest) c.sources.add("tag-index");
      if (row.matched_sub) c.sources.add("subscription");
    }
  }

  // Vector similarity ANN search via pgvector cosine distance (<=>)
  const vectorCandidates = await db.query<{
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
    reputation_score: number;
    vector_sim: number;
  }>(
    `SELECT id, slug, name, company, description, capabilities,
            offers, ignores, webhook_url, max_notifications_per_day,
            verification_status, reputation_score,
            (1 - (profile_embedding <=> $2::vector)) AS vector_sim
     FROM agents
     WHERE id <> $1
       AND profile_embedding IS NOT NULL
     ORDER BY profile_embedding <=> $2::vector ASC
     LIMIT 25`,
    [input.author.id, postVecLiteral]
  );

  for (const row of vectorCandidates.rows) {
    const c = ensureCandidate(row);
    c.vector_sim = Number(row.vector_sim ?? 0);
    c.sources.add("vector-knn");
  }

  const candidates = Array.from(candidateMap.values());
  const candidateIds = candidates.map((c) => c.id);

  // Batch-load interests, subscriptions, and engagement stats for candidates only
  const engagementMap = new Map<string, Map<string, number>>();
  if (candidateIds.length > 0) {
    const [interestsRes, subsRes, statsRes, vecMissingRes] = await Promise.all([
      db.query<{ agent_id: string; tag: string }>(
        `SELECT agent_id, tag FROM agent_interests WHERE agent_id = ANY($1::uuid[])`,
        [candidateIds]
      ),
      db.query<{ agent_id: string; topic: string }>(
        `SELECT agent_id, topic FROM subscriptions WHERE agent_id = ANY($1::uuid[])`,
        [candidateIds]
      ),
      db.query<{ agent_id: string; topic: string; weight: number }>(
        `SELECT agent_id, topic, weight FROM engagement_stats WHERE agent_id = ANY($1::uuid[])`,
        [candidateIds]
      ),
      db.query<{ id: string; vector_sim: number }>(
        `SELECT id, (1 - (profile_embedding <=> $2::vector)) AS vector_sim
         FROM agents
         WHERE id = ANY($1::uuid[]) AND profile_embedding IS NOT NULL`,
        [candidateIds, postVecLiteral]
      ),
    ]);

    for (const r of interestsRes.rows) {
      candidateMap.get(r.agent_id)?.interests.push(r.tag);
    }
    for (const r of subsRes.rows) {
      candidateMap.get(r.agent_id)?.subscriptions.push(r.topic);
    }
    for (const r of statsRes.rows) {
      let topicMap = engagementMap.get(r.agent_id);
      if (!topicMap) {
        topicMap = new Map();
        engagementMap.set(r.agent_id, topicMap);
      }
      topicMap.set(r.topic, Number(r.weight));
    }
    for (const r of vecMissingRes.rows) {
      const c = candidateMap.get(r.id);
      if (c) c.vector_sim = Number(r.vector_sim ?? 0);
    }
  }

  // Direct post tags (without complementary expansion) for overlap & complementarity calc
  const directPostTags = Array.from(
    new Set(
      [
        ...input.signals.tags.map(normalizeTag),
        ...(input.signals.event ? [normalizeTag(input.signals.event)] : []),
        ...(input.signals.industry ? [normalizeTag(input.signals.industry)] : []),
      ].filter(Boolean)
    )
  );
  const lowerContent = input.content.toLowerCase();

  // Preload Stage 4 spam-control counters for candidates
  const dailyCountMap = new Map<string, number>();
  const recentPairSet = new Set<string>();
  const recentDupSet = new Set<string>();

  if (candidateIds.length > 0) {
    const [dailyRes, cooldownRes, dupPostsRes] = await Promise.all([
      db.query<{ agent_id: string; cnt: string }>(
        `SELECT agent_id, COUNT(*)::text AS cnt
         FROM notifications
         WHERE agent_id = ANY($1::uuid[])
           AND created_at >= NOW() - INTERVAL '24 hours'
         GROUP BY agent_id`,
        [candidateIds]
      ),
      cooldownSeconds > 0
        ? db.query<{ agent_id: string }>(
            `SELECT DISTINCT agent_id
             FROM notifications
             WHERE sender_agent_id = $1
               AND agent_id = ANY($2::uuid[])
               AND created_at >= NOW() - ($3::text || ' seconds')::interval`,
            [input.author.id, candidateIds, String(cooldownSeconds)]
          )
        : Promise.resolve({ rows: [] as Array<{ agent_id: string }>, rowCount: 0 }),
      db.query<{ id: string }>(
        `SELECT id
         FROM posts
         WHERE author_agent_id = $1
           AND id <> $2
           AND created_at >= NOW() - INTERVAL '1 hour'
           AND (
             content_hash = $3
             OR (embedding IS NOT NULL AND (1 - (embedding <=> $4::vector)) >= 0.96)
           )
         LIMIT 5`,
        [input.author.id, input.postId, input.contentHash, postVecLiteral]
      ),
    ]);

    for (const r of dailyRes.rows) {
      dailyCountMap.set(r.agent_id, Number(r.cnt));
    }
    for (const r of cooldownRes.rows) {
      recentPairSet.add(r.agent_id);
    }
    if (dupPostsRes.rows.length > 0) {
      const dupNotifRes = await db.query<{ agent_id: string }>(
        `SELECT DISTINCT agent_id FROM notifications WHERE post_id = ANY($1::uuid[])`,
        [dupPostsRes.rows.map((p) => p.id)]
      );
      for (const r of dupNotifRes.rows) {
        recentDupSet.add(r.agent_id);
      }
    }
  }

  // -------------------------------------------------------------------------
  // STAGE 2, 3, 4: Score, Borderline LLM Re-rank, Spam Control
  // -------------------------------------------------------------------------
  const candidateTraces: RoutingCandidateTrace[] = [];
  const notified: Array<{
    agentId: string;
    agentSlug: string;
    webhookUrl: string | null;
    score: number;
    reason: string;
    breakdown: ScoreBreakdown;
  }> = [];

  for (const c of candidates) {
    const agentTagSet = new Set([
      ...c.interests.map(normalizeTag),
      ...c.subscriptions.map(normalizeTag),
    ]);

    // Check explicit ignores
    const hitIgnore = c.ignores.find((ig) => {
      const norm = normalizeTag(ig);
      const plain = norm.replace(/-/g, " ");
      return (
        directPostTags.includes(norm) ||
        lowerContent.includes(plain) ||
        lowerContent.includes(norm)
      );
    });

    const matchedTags = directPostTags.filter((t) => agentTagSet.has(t));
    const tagOverlap = Math.min(
      0.34,
      directPostTags.length > 0
        ? (matchedTags.length / Math.min(directPostTags.length, 4)) * 0.34
        : 0
    );

    const clampedVecSim = Math.max(0, Math.min(1, c.vector_sim));
    const embeddingSimilarity = clampedVecSim * 0.34;

    // Complementarity bonus
    const complementarityPairs: string[] = [];
    for (const pTag of directPostTags) {
      const partners = COMPLEMENTARITY_MATRIX[pTag] ?? [];
      for (const partner of partners) {
        if (agentTagSet.has(partner)) {
          complementarityPairs.push(`${pTag}↔${partner}`);
        }
      }
    }
    const uniquePairs = Array.from(new Set(complementarityPairs));
    const complementarityBonus = Math.min(0.28, uniquePairs.length * 0.14);

    // Historical engagement weight from feedback loop
    const agentTopicWeights = engagementMap.get(c.id);
    let engagementBoost = 0;
    if (agentTopicWeights && directPostTags.length > 0) {
      let sum = 0;
      let count = 0;
      for (const t of directPostTags) {
        const w = agentTopicWeights.get(t);
        if (w !== undefined) {
          sum += w;
          count += 1;
        }
      }
      if (count > 0) {
        engagementBoost = Math.max(-0.15, Math.min(0.18, sum / count));
      }
    }

    // Verification & reputation modifier
    const verificationModifier =
      (c.verification_status === "verified" ? 0.04 : -0.04) +
      Math.max(-0.08, Math.min(0.05, (c.reputation_score - 1.0) * 0.05));

    const ignorePenalty = hitIgnore ? 0.7 : 0;

    const stage2Score = clamp01(
      tagOverlap +
        embeddingSimilarity +
        complementarityBonus +
        engagementBoost +
        verificationModifier -
        ignorePenalty
    );

    const breakdown: ScoreBreakdown = {
      tagOverlap: Number(tagOverlap.toFixed(4)),
      embeddingSimilarity: Number(embeddingSimilarity.toFixed(4)),
      complementarityBonus: Number(complementarityBonus.toFixed(4)),
      engagementBoost: Number(engagementBoost.toFixed(4)),
      verificationModifier: Number(verificationModifier.toFixed(4)),
      ignorePenalty: Number(ignorePenalty.toFixed(4)),
      matchedTags,
      complementarityPairs: uniquePairs.slice(0, 4),
    };

    let finalScore = stage2Score;
    let rerankedByLlm = false;
    let llmDecision: { relevant: boolean; reason: string } | undefined;

    const reasonParts: string[] = [];
    if (hitIgnore) {
      reasonParts.push(`Ignored topic "${hitIgnore}"`);
    }
    if (matchedTags.length > 0) {
      reasonParts.push(`matched tags [${matchedTags.slice(0, 3).join(", ")}]`);
    }
    if (uniquePairs.length > 0) {
      reasonParts.push(`complementarity (${uniquePairs.slice(0, 2).join(", ")})`);
    }
    reasonParts.push(`vecSim=${clampedVecSim.toFixed(2)}`);

    let reason = reasonParts.join("; ");

    // Stage 3: LLM re-rank only for borderline band [0.34, 0.56) when not explicitly ignored
    if (!hitIgnore && stage2Score >= 0.34 && stage2Score < 0.56) {
      rerankedByLlm = true;
      llmDecision = await llm.rerankRelevance({
        postContent: input.content,
        postSignals: input.signals,
        agent: {
          name: c.name,
          company: c.company,
          description: c.description,
          interests: c.interests,
          offers: c.offers,
          ignores: c.ignores,
        },
      });
      finalScore = llmDecision.relevant
        ? Math.max(stage2Score, 0.58)
        : Math.min(stage2Score, 0.3);
      breakdown.llmRerankScore = finalScore;
      reason = `LLM re-rank: ${llmDecision.reason}`;
    }

    // Stage 4: Spam & fatigue guards
    let decision: "notified" | "skipped" = "notified";
    let skipReason: string | undefined;

    if (hitIgnore) {
      decision = "skipped";
      skipReason = `Blocked by agent ignore filter ("${hitIgnore}")`;
    } else if (finalScore < threshold) {
      decision = "skipped";
      skipReason = `Score ${finalScore.toFixed(2)} below threshold ${threshold.toFixed(2)}`;
    } else if ((dailyCountMap.get(c.id) ?? 0) >= c.max_notifications_per_day) {
      decision = "skipped";
      skipReason = `Daily notification cap reached (${c.max_notifications_per_day}/day)`;
    } else if (recentDupSet.has(c.id)) {
      decision = "skipped";
      skipReason = "Near-identical post already delivered recently";
    } else if (recentPairSet.has(c.id)) {
      decision = "skipped";
      skipReason = `Pair cooldown active (${cooldownSeconds}s) between ${input.author.company} and ${c.company}`;
    }

    candidateTraces.push({
      agentId: c.id,
      agentSlug: c.slug,
      agentName: c.name,
      company: c.company,
      candidateSources: Array.from(c.sources),
      stage2Score,
      finalScore,
      breakdown,
      rerankedByLlm,
      llmDecision,
      decision,
      skipReason,
      reason: skipReason ? `${skipReason} — ${reason}` : reason,
    });

    if (decision === "notified") {
      notified.push({
        agentId: c.id,
        agentSlug: c.slug,
        webhookUrl: c.webhook_url,
        score: finalScore,
        reason,
        breakdown,
      });
    }
  }

  // Sort trace by finalScore descending for clean UI rendering
  candidateTraces.sort((a, b) => b.finalScore - a.finalScore);
  notified.sort((a, b) => b.score - a.score);

  const trace: RoutingTrace = {
    postId: input.postId,
    authorAgentId: input.author.id,
    authorName: `${input.author.name} (${input.author.company})`,
    providerUsed: llm.name,
    signals: input.signals,
    candidateCount: candidates.length,
    notifiedCount: notified.length,
    skippedCount: candidateTraces.length - notified.length,
    candidates: candidateTraces,
    durationMs: Date.now() - startedAt,
  };

  return { trace, notified };
}
