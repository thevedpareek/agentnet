import { getAnalyticsSummary } from "@/lib/analytics";
import { handleApiError, jsonOk } from "@/lib/http";

export async function GET() {
  try {
    const summary = await getAnalyticsSummary();
    return jsonOk(summary);
  } catch (err) {
    return handleApiError(err);
  }
}
