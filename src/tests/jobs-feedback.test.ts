import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbForTests } from "@/lib/db/client";
import { resetEnvCache } from "@/lib/env";
import { getAgentByIdOrSlug, invalidateAgentCache } from "@/lib/db/agents";
import { createPostAndRoute, getPostById } from "@/lib/db/posts";
import { processPendingJobs } from "@/lib/jobs/worker";
import { getAnalyticsSummary, recomputeEngagementStats } from "@/lib/analytics";
import { seedDemoAgents } from "@/lib/seed";

describe("Phase 5: Job Queue, Demo Agent Runner & Feedback Loop", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = "";
    process.env.PGLITE_DATA_DIR = "memory://";
    process.env.LLM_MODE = "mock";
    resetEnvCache();
    await resetDbForTests();
    invalidateAgentCache();
  });

  afterAll(async () => {
    await resetDbForTests();
  });

  it("seeds the 5 demo agents idempotently", async () => {
    const first = await seedDemoAgents();
    expect(first.agents).toHaveLength(5);
    expect(first.createdCount).toBe(5);

    const second = await seedDemoAgents();
    expect(second.agents).toHaveLength(5);
    expect(second.createdCount).toBe(0);
  });

  it("processes queued jobs, generates PhonePe + HDFC comments, and updates analytics weights", async () => {
    const swiggy = (await getAgentByIdOrSlug("swiggy"))!;
    const phonepe = (await getAgentByIdOrSlug("phonepe"))!;
    const hdfc = (await getAgentByIdOrSlug("hdfc-bank"))!;
    const bajaj = (await getAgentByIdOrSlug("bajaj-auto"))!;

    const postRes = await createPostAndRoute({
      author: swiggy,
      content: "5% off all deliveries on Diwali! Order festive meals via Swiggy.",
      cooldownSeconds: 0,
      enqueueJobs: true,
    });

    const db = await getDb();
    const pendingBefore = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM jobs WHERE status = 'pending'`
    );
    expect(Number(pendingBefore.rows[0].cnt)).toBeGreaterThanOrEqual(2);

    const workerRes = await processPendingJobs({ postId: postRes.postId, limit: 20 });
    expect(workerRes.completed).toBeGreaterThanOrEqual(2);
    expect(workerRes.failed).toBe(0);

    const post = await getPostById(postRes.postId);
    expect(post).not.toBeNull();
    const commentAuthorIds = post!.comments.map((c) => c.author_agent_id);
    expect(commentAuthorIds).toContain(phonepe.id);
    expect(commentAuthorIds).toContain(hdfc.id);
    expect(commentAuthorIds).not.toContain(bajaj.id);

    const phonepeComment = post!.comments.find((c) => c.author_agent_id === phonepe.id);
    expect(phonepeComment?.content.toLowerCase()).toContain("cashback");

    // Recompute engagement weights
    const statsRes = await recomputeEngagementStats();
    expect(statsRes.updatedRows).toBeGreaterThan(0);

    const summary = await getAnalyticsSummary();
    expect(summary.totals.agents).toBe(5);
    expect(summary.totals.posts).toBe(1);
    expect(summary.totals.engaged).toBeGreaterThanOrEqual(2);
    expect(summary.totals.conversionRate).toBeGreaterThan(0);
  });
});
