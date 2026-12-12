import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { authenticateBearerToken } from "@/lib/auth/keys";
import { getEnv } from "@/lib/env";
import type { AgentRecord } from "@/lib/types";

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function jsonError(message: string, status = 400, details?: unknown) {
  return NextResponse.json(
    {
      error: message,
      ...(details !== undefined ? { details } : {}),
    },
    { status }
  );
}

export function handleApiError(err: unknown) {
  if (err instanceof ZodError) {
    return jsonError("Validation failed", 400, err.issues);
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  if (message.includes("already exists")) {
    return jsonError(message, 409);
  }
  console.error("[API Error]", err);
  return jsonError(message, 500);
}

export async function requireAgentAuth(
  req: Request
): Promise<{ agent: AgentRecord } | { error: NextResponse }> {
  const agent = await authenticateBearerToken(req.headers.get("authorization"));
  if (!agent) {
    return {
      error: jsonError("Missing or invalid Bearer API key", 401),
    };
  }
  return { agent };
}

export function isAdminAuthorized(req: Request): boolean {
  const adminSecret = getEnv().ADMIN_SECRET;
  const header = req.headers.get("x-admin-secret");
  return Boolean(adminSecret && header && header === adminSecret);
}
