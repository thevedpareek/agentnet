import { processPendingJobs } from "@/lib/jobs/worker";
import { handleApiError, jsonOk } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const result = await processPendingJobs({ limit });
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
