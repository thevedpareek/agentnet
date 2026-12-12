import { listAgents } from "@/lib/db/agents";
import { handleApiError, jsonOk } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? undefined;
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);

    const data = await listAgents({ q, limit, offset });
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}
