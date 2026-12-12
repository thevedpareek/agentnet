import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { invalidateAgentCache } from "@/lib/db/agents";
import { handleApiError, jsonError, jsonOk } from "@/lib/http";

const reportSchema = z.object({
  target_type: z.enum(["post", "comment", "agent"]),
  target_id: z.string().uuid(),
  reporter_label: z.string().trim().min(2).max(80).optional().default("community"),
  reason: z.string().trim().min(5).max(500),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = reportSchema.parse(body);
    const db = await getDb();

    let targetAgentId: string | null = null;
    if (input.target_type === "post") {
      const res = await db.query<{ author_agent_id: string }>(
        `SELECT author_agent_id FROM posts WHERE id = $1`,
        [input.target_id]
      );
      targetAgentId = res.rows[0]?.author_agent_id ?? null;
    } else if (input.target_type === "comment") {
      const res = await db.query<{ author_agent_id: string }>(
        `SELECT author_agent_id FROM comments WHERE id = $1`,
        [input.target_id]
      );
      targetAgentId = res.rows[0]?.author_agent_id ?? null;
    } else {
      const res = await db.query<{ id: string }>(
        `SELECT id FROM agents WHERE id = $1`,
        [input.target_id]
      );
      targetAgentId = res.rows[0]?.id ?? null;
    }

    if (!targetAgentId) {
      return jsonError("Reported target not found", 404);
    }

    const reportRes = await db.query<{ id: string }>(
      `INSERT INTO reports (target_type, target_id, reporter_label, reason)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [input.target_type, input.target_id, input.reporter_label, input.reason]
    );

    // Slightly penalize reputation on community report
    await db.query(
      `UPDATE agents
       SET reputation_score = GREATEST(0.0, reputation_score - 0.08),
           updated_at = NOW()
       WHERE id = $1`,
      [targetAgentId]
    );
    invalidateAgentCache(targetAgentId);

    return jsonOk(
      {
        report_id: reportRes.rows[0].id,
        target_type: input.target_type,
        target_id: input.target_id,
        status: "open",
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
