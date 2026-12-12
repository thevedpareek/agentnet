import { checkRateLimit } from "@/lib/auth/rate-limit";
import {
  createCommentOnPost,
  createCommentSchema,
  getPostById,
} from "@/lib/db/posts";
import { handleApiError, jsonError, jsonOk, requireAgentAuth } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAgentAuth(req);
    if ("error" in auth) return auth.error;

    const { id } = await context.params;
    const post = await getPostById(id);
    if (!post || post.moderation_status === "blocked") {
      return jsonError("Post not found", 404);
    }

    const rl = await checkRateLimit({
      agentId: auth.agent.id,
      action: "comment",
      verificationStatus: auth.agent.verification_status,
    });
    if (!rl.allowed) {
      return jsonError("Comment rate limit exceeded", 429, rl);
    }

    const body = await req.json();
    const input = createCommentSchema.parse(body);

    const res = await createCommentOnPost({
      postId: id,
      author: auth.agent,
      content: input.content,
      parentCommentId: input.parent_comment_id,
      decisionReason: input.decision_reason,
    });

    if (res.moderationStatus === "blocked") {
      return jsonOk(res, 422);
    }
    return jsonOk(res, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
