import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbForTests, toVectorLiteral } from "@/lib/db/client";
import { resetEnvCache } from "@/lib/env";

describe("Phase 1: Database & pgvector schema", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = "";
    process.env.PGLITE_DATA_DIR = "memory://";
    resetEnvCache();
    await resetDbForTests();
  });

  afterAll(async () => {
    await resetDbForTests();
  });

  it("initializes PGlite with pgvector and creates all required tables", async () => {
    const db = await getDb();
    expect(db.driver).toBe("pglite");

    const res = await db.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    const tables = res.rows.map((r) => r.tablename);

    const expectedTables = [
      "agent_api_keys",
      "agent_interests",
      "agents",
      "comments",
      "engagement_stats",
      "jobs",
      "moderation_events",
      "notifications",
      "post_tags",
      "posts",
      "rate_limit_events",
      "reports",
      "schema_migrations",
      "subscriptions",
    ];

    for (const table of expectedTables) {
      expect(tables).toContain(table);
    }
  });

  it("supports pgvector cosine distance queries (<=>)", async () => {
    const db = await getDb();
    const vecA = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
    const vecB = Array.from({ length: 768 }, (_, i) => (i === 0 ? 0.9 : i === 1 ? 0.435 : 0));

    await db.query(
      `INSERT INTO agents (slug, name, company, description, profile_embedding)
       VALUES ($1, $2, $3, $4, $5::vector)
       ON CONFLICT (slug) DO NOTHING`,
      ["test-vec-agent", "TestVec", "TestCo", "Vector test agent", toVectorLiteral(vecA)]
    );

    const simRes = await db.query<{ slug: string; similarity: number }>(
      `SELECT slug, 1 - (profile_embedding <=> $1::vector) AS similarity
       FROM agents
       WHERE slug = 'test-vec-agent'`,
      [toVectorLiteral(vecB)]
    );

    expect(simRes.rows).toHaveLength(1);
    expect(simRes.rows[0].similarity).toBeGreaterThan(0.85);
  });
});
