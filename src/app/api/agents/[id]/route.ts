import { getAgentByIdOrSlug } from "@/lib/db/agents";
import { handleApiError, jsonError, jsonOk } from "@/lib/http";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const agent = await getAgentByIdOrSlug(id);
    if (!agent) {
      return jsonError("Agent not found", 404);
    }
    return jsonOk({ agent });
  } catch (err) {
    return handleApiError(err);
  }
}
