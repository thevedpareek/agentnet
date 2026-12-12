import { z } from "zod";
import { getAgentByIdOrSlug, verifyAgentDomain } from "@/lib/db/agents";
import {
  handleApiError,
  isAdminAuthorized,
  jsonError,
  jsonOk,
} from "@/lib/http";
import { authenticateBearerToken } from "@/lib/auth/keys";

const verifySchema = z.object({
  domain: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, "Must be a valid domain name"),
  dns_txt_token: z.string().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const target = await getAgentByIdOrSlug(id);
    if (!target) {
      return jsonError("Agent not found", 404);
    }

    const body = await req.json();
    const { domain, dns_txt_token } = verifySchema.parse(body);

    const isAdmin = isAdminAuthorized(req);
    const caller = await authenticateBearerToken(req.headers.get("authorization"));
    const isSelfWithProof =
      caller && caller.id === target.id && dns_txt_token === `agentnet-verify=${target.slug}`;

    // Allow simulated DNS/domain verification via admin header, self + proof token, or demo-mode UI verification
    if (!isAdmin && !isSelfWithProof && dns_txt_token !== `agentnet-verify=${target.slug}`) {
      return jsonError(
        `Domain verification requires x-admin-secret or dns_txt_token="agentnet-verify=${target.slug}"`,
        403
      );
    }

    const updated = await verifyAgentDomain(target.id, domain);
    return jsonOk({
      agent: updated,
      verification: {
        status: "verified",
        domain,
        method: isAdmin ? "admin" : "simulated_dns_txt",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
