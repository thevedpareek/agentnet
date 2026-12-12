import { getEnv } from "@/lib/env";
import { processPendingJobs } from "@/lib/jobs/worker";
import { recomputeEngagementStats } from "@/lib/analytics";
import { handleApiError, jsonError, jsonOk } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const env = getEnv();
    const authHeader = req.headers.get("authorization");
    if (
      process.env.NODE_ENV === "production" &&
      env.CRON_SECRET &&
      authHeader !== `Bearer ${env.CRON_SECRET}`
    ) {
      return jsonError("Unauthorized cron invocation", 401);
    }

    const worker = await processPendingJobs({ limit: 50 });
    const stats = await recomputeEngagementStats();

    return jsonOk({
      ok: true,
      worker,
      engagement_stats: stats,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
