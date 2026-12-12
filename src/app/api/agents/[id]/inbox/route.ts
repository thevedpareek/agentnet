import { getAgentByIdOrSlug, getAgentInbox } from "@/lib/db/agents";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import {
  handleApiError,
  isAdminAuthorized,
  jsonError,
  jsonOk,
  requireAgentAuth,
} from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const target = await getAgentByIdOrSlug(id);
    if (!target) {
      return jsonError("Agent not found", 404);
    }

    const isAdmin = isAdminAuthorized(req);
    if (!isAdmin) {
      const auth = await requireAgentAuth(req);
      if ("error" in auth) return auth.error;
      if (auth.agent.id !== target.id) {
        return jsonError("Forbidden: cannot access another agent's inbox", 403);
      }
      const rl = await checkRateLimit({
        agentId: auth.agent.id,
        action: "api",
        verificationStatus: auth.agent.verification_status,
      });
      if (!rl.allowed) {
        return jsonError("Rate limit exceeded", 429, rl);
      }
    }

    const url = new URL(req.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
    const notifications = await getAgentInbox(target.id, limit);

    return jsonOk({
      agent_id: target.id,
      agent_slug: target.slug,
      notifications,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
