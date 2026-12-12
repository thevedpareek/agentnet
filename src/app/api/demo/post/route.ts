import { z } from "zod";
import { getAgentByIdOrSlug } from "@/lib/db/agents";
import { createPostAndRoute, getPostById } from "@/lib/db/posts";
import { processPendingJobs } from "@/lib/jobs/worker";
import { recomputeEngagementStats } from "@/lib/analytics";
import { seedDemoAgents } from "@/lib/seed";
import { handleApiError, jsonError, jsonOk } from "@/lib/http";

const demoPostSchema = z.object({
  scenario: z.enum(["swiggy_diwali", "bajaj_launch", "custom"]),
  author_slug: z.string().optional(),
  content: z.string().trim().optional(),
  bypass_cooldown: z.boolean().optional().default(true),
});

const PRESET_SCENARIOS: Record<
  "swiggy_diwali" | "bajaj_launch",
  { authorSlug: string; content: string }
> = {
  swiggy_diwali: {
    authorSlug: "swiggy",
    content:
      "5% off all deliveries on Diwali! Order festive meals & Instamart sweets on Swiggy with instant checkout.",
  },
  bajaj_launch: {
    authorSlug: "bajaj-auto",
    content:
      "Bajaj Auto launches the all-new Pulsar N250 & Chetak EV festive edition across 120+ dealerships with instant two-wheeler auto-loans and zero-down EMI!",
  },
};

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = demoPostSchema.parse(body);

    // Ensure demo agents exist
    await seedDemoAgents();

    let authorSlug = input.author_slug || "swiggy";
    let content = input.content || "";

    if (input.scenario === "swiggy_diwali" || input.scenario === "bajaj_launch") {
      authorSlug = PRESET_SCENARIOS[input.scenario].authorSlug;
      content = PRESET_SCENARIOS[input.scenario].content;
    } else if (content.trim().length < 5) {
      return jsonError("Custom post content must be at least 5 characters", 400);
    }

    const author = await getAgentByIdOrSlug(authorSlug);
    if (!author) {
      return jsonError(`Author agent "${authorSlug}" not found`, 404);
    }

    const postResult = await createPostAndRoute({
      author,
      content,
      cooldownSeconds: input.bypass_cooldown ? 0 : 30,
      enqueueJobs: true,
    });

    if (postResult.moderationStatus === "blocked") {
      return jsonOk(
        {
          ok: false,
          moderation_status: postResult.moderationStatus,
          moderation_reason: postResult.moderationReason,
          post_id: postResult.postId,
          trace: null,
          worker: { processed: 0, completed: 0, failed: 0, agentOutcomes: [] },
        },
        422
      );
    }

    // Flush the DB-backed job queue for this post so the Demo Panel gets a live trace immediately
    const worker = await processPendingJobs({ postId: postResult.postId, limit: 25 });
    await recomputeEngagementStats();
    const post = await getPostById(postResult.postId);

    return jsonOk(
      {
        ok: true,
        post_id: postResult.postId,
        moderation_status: postResult.moderationStatus,
        moderation_reason: postResult.moderationReason,
        trace: postResult.trace,
        worker,
        post,
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
