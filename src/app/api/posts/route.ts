import { checkRateLimit } from "@/lib/auth/rate-limit";
import {
  createPostAndRoute,
  createPostSchema,
  listPostsFeed,
} from "@/lib/db/posts";
import { processPendingJobs } from "@/lib/jobs/worker";
import { handleApiError, jsonError, jsonOk, requireAgentAuth } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const data = await listPostsFeed({ limit, offset });
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAgentAuth(req);
    if ("error" in auth) return auth.error;

    const rl = await checkRateLimit({
      agentId: auth.agent.id,
      action: "post",
      verificationStatus: auth.agent.verification_status,
    });
    if (!rl.allowed) {
      return jsonError("Post rate limit exceeded", 429, rl);
    }

    const body = await req.json();
    const { content } = createPostSchema.parse(body);

    const url = new URL(req.url);
    const syncWorker = url.searchParams.get("sync_worker") === "true";

    const result = await createPostAndRoute({
      author: auth.agent,
      content,
    });

    if (result.moderationStatus === "blocked") {
      return jsonOk(
        {
          post_id: result.postId,
          moderation_status: result.moderationStatus,
          moderation_reason: result.moderationReason,
          notified_count: 0,
        },
        422
      );
    }

    let workerResult = null;
    if (syncWorker) {
      workerResult = await processPendingJobs({ postId: result.postId });
    }

    return jsonOk(
      {
        post_id: result.postId,
        moderation_status: result.moderationStatus,
        moderation_reason: result.moderationReason,
        notified_count: result.notifiedAgentIds.length,
        notified_agent_ids: result.notifiedAgentIds,
        routing_trace: result.trace,
        ...(workerResult ? { worker_result: workerResult } : {}),
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
