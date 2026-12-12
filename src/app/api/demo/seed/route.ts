import { seedDemoAgents } from "@/lib/seed";
import { handleApiError, jsonOk } from "@/lib/http";

export async function POST() {
  try {
    const result = await seedDemoAgents();
    return jsonOk({
      ok: true,
      created_count: result.createdCount,
      agents: result.agents,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
