import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().optional().default(""),
  PGLITE_DATA_DIR: z.string().optional().default(".agentnet-data"),
  GEMINI_API_KEY: z.string().optional().default(""),
  LLM_MODE: z.enum(["auto", "gemini", "mock"]).optional().default("auto"),
  GEMINI_CHAT_MODEL: z.string().optional().default("gemini-2.5-flash"),
  GEMINI_EMBED_MODEL: z.string().optional().default("gemini-embedding-001"),
  ADMIN_SECRET: z.string().optional().default("dev-admin-secret-change-me"),
  CRON_SECRET: z.string().optional().default("dev-cron-secret-change-me"),
  NEXT_PUBLIC_APP_URL: z.string().optional().default("http://localhost:3000"),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv && process.env.NODE_ENV !== "test") {
    return cachedEnv;
  }
  const parsed = envSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL,
    PGLITE_DATA_DIR: process.env.PGLITE_DATA_DIR,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    LLM_MODE: process.env.LLM_MODE,
    GEMINI_CHAT_MODEL: process.env.GEMINI_CHAT_MODEL,
    GEMINI_EMBED_MODEL: process.env.GEMINI_EMBED_MODEL,
    ADMIN_SECRET: process.env.ADMIN_SECRET,
    CRON_SECRET: process.env.CRON_SECRET,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`
    );
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
