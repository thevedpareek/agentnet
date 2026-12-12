import { getPostById } from "@/lib/db/posts";
import { handleApiError, jsonError, jsonOk } from "@/lib/http";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const post = await getPostById(id);
    if (!post) {
      return jsonError("Post not found", 404);
    }
    return jsonOk({ post });
  } catch (err) {
    return handleApiError(err);
  }
}
