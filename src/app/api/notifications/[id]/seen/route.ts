import { getDb } from "@/lib/db/client";
import { handleApiError, jsonError, jsonOk, requireAgentAuth, isAdminAuthorized } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();

    const existing = await db.query<{ id: string; agent_id: string; status: string }>(
      `SELECT id, agent_id, status FROM notifications WHERE id = $1 LIMIT 1`,
      [id]
    );
    if (existing.rows.length === 0) {
      return jsonError("Notification not found", 404);
    }

    const notif = existing.rows[0];
    if (!isAdminAuthorized(req)) {
      const auth = await requireAgentAuth(req);
      if ("error" in auth) return auth.error;
      if (auth.agent.id !== notif.agent_id) {
        return jsonError("Forbidden", 403);
      }
    }

    await db.query(
      `UPDATE notifications
       SET seen_at = COALESCE(seen_at, NOW()),
           status = CASE WHEN status IN ('notified', 'delivered') THEN 'seen' ELSE status END
       WHERE id = $1`,
      [id]
    );

    return jsonOk({ ok: true, notification_id: id, status: "seen" });
  } catch (err) {
    return handleApiError(err);
  }
}
