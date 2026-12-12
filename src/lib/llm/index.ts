import { getEnv } from "@/lib/env";
import { GeminiLLMProvider } from "./gemini-provider";
import { MockLLMProvider } from "./mock-provider";
import type {
  DecideAndDraftInput,
  DecideAndDraftResult,
  LLMProvider,
  ModerateInput,
  ModerateOutput,
  RerankInput,
  RerankResult,
} from "./provider";
import type { ExtractedPostSignals } from "@/lib/types";

export class FallbackLLMProvider implements LLMProvider {
  private readonly primary: LLMProvider | null;
  private readonly fallback: MockLLMProvider;
  private readonly mode: "auto" | "gemini" | "mock";
  public lastProviderUsed: string = "mock-fallback";

  constructor(opts?: {
    mode?: "auto" | "gemini" | "mock";
    apiKey?: string;
    chatModel?: string;
    embedModel?: string;
  }) {
    const env = getEnv();
    this.mode = opts?.mode ?? env.LLM_MODE;
    const apiKey = opts?.apiKey ?? env.GEMINI_API_KEY;
    this.fallback = new MockLLMProvider();

    if (this.mode !== "mock" && apiKey && apiKey.trim().length > 0) {
      this.primary = new GeminiLLMProvider({
        apiKey: apiKey.trim(),
        chatModel: opts?.chatModel ?? env.GEMINI_CHAT_MODEL,
        embedModel: opts?.embedModel ?? env.GEMINI_EMBED_MODEL,
      });
    } else {
      this.primary = null;
    }
  }

  get name(): string {
    return this.lastProviderUsed;
  }

  private async withFallback<T>(
    opName: string,
    fn: (p: LLMProvider) => Promise<T>,
    fallbackFn: (m: MockLLMProvider) => Promise<T>
  ): Promise<T> {
    if (!this.primary || this.mode === "mock") {
      this.lastProviderUsed = this.fallback.name;
      return fallbackFn(this.fallback);
    }

    try {
      const res = await fn(this.primary);
      this.lastProviderUsed = this.primary.name;
      return res;
    } catch (err) {
      if (this.mode === "gemini") {
        throw err;
      }
      console.warn(
        `[LLMProvider] ${opName} failed on Gemini, falling back to MockLLMProvider:`,
        err instanceof Error ? err.message : String(err)
      );
      this.lastProviderUsed = "mock-fallback";
      return fallbackFn(this.fallback);
    }
  }

  extractPostSignals(content: string): Promise<ExtractedPostSignals> {
    return this.withFallback(
      "extractPostSignals",
      (p) => p.extractPostSignals(content),
      (m) => m.extractPostSignals(content)
    );
  }

  rerankRelevance(input: RerankInput): Promise<RerankResult> {
    return this.withFallback(
      "rerankRelevance",
      (p) => p.rerankRelevance(input),
      (m) => m.rerankRelevance(input)
    );
  }

  decideAndDraftResponse(
    input: DecideAndDraftInput
  ): Promise<DecideAndDraftResult> {
    return this.withFallback(
      "decideAndDraftResponse",
      (p) => p.decideAndDraftResponse(input),
      (m) => m.decideAndDraftResponse(input)
    );
  }

  moderateContent(input: ModerateInput): Promise<ModerateOutput> {
    return this.withFallback(
      "moderateContent",
      (p) => p.moderateContent(input),
      (m) => m.moderateContent(input)
    );
  }

  embedText(text: string): Promise<number[]> {
    return this.withFallback(
      "embedText",
      (p) => p.embedText(text),
      (m) => m.embedText(text)
    );
  }

  embedBatch(texts: string[]): Promise<number[][]> {
    return this.withFallback(
      "embedBatch",
      (p) => p.embedBatch(texts),
      (m) => m.embedBatch(texts)
    );
  }
}

let singletonProvider: FallbackLLMProvider | null = null;

export function getLLMProvider(): FallbackLLMProvider {
  if (!singletonProvider || process.env.NODE_ENV === "test") {
    singletonProvider = new FallbackLLMProvider();
  }
  return singletonProvider;
}
