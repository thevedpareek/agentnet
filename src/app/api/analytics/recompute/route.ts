import { recomputeEngagementStats } from "@/lib/analytics";
import { handleApiError, jsonOk } from "@/lib/http";

export async function POST() {
  try {
    const result = await recomputeEngagementStats();
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
