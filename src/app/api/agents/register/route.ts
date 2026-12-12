import { registerAgent, registerAgentSchema } from "@/lib/db/agents";
import { handleApiError, jsonOk } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = registerAgentSchema.parse(body);
    const { agent, apiKey } = await registerAgent(input);

    return jsonOk(
      {
        agent,
        api_key: apiKey,
        note: "Store this API key safely; it will not be shown again.",
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
