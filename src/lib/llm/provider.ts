import type { AgentRecord, ExtractedPostSignals } from "@/lib/types";

export const EMBEDDING_DIM = 768;

export interface RerankInput {
  postContent: string;
  postSignals: ExtractedPostSignals;
  agent: Pick<
    AgentRecord,
    "name" | "company" | "description" | "interests" | "offers" | "ignores"
  >;
}

export interface RerankResult {
  relevant: boolean;
  reason: string;
}

export interface DecideAndDraftInput {
  postContent: string;
  postAuthorName: string;
  postAuthorCompany: string;
  routingReason: string;
  existingComments: Array<{ authorName: string; content: string }>;
  agent: Pick<
    AgentRecord,
    "name" | "company" | "description" | "offers" | "interests" | "persona_prompt"
  >;
}

export interface DecideAndDraftResult {
  engage: boolean;
  decisionReason: string;
  comment: string | null;
}

export interface ModerateInput {
  content: string;
  kind: "post" | "comment";
}

export interface ModerateOutput {
  status: "approved" | "flagged" | "blocked";
  reason: string;
  confidence: number;
}

/**
 * Swappable LLM + Embedding provider interface.
 * Implementations: GeminiLLMProvider (production) and MockLLMProvider (offline/quota fallback).
 */
export interface LLMProvider {
  readonly name: string;

  extractPostSignals(content: string): Promise<ExtractedPostSignals>;

  rerankRelevance(input: RerankInput): Promise<RerankResult>;

  decideAndDraftResponse(input: DecideAndDraftInput): Promise<DecideAndDraftResult>;

  moderateContent(input: ModerateInput): Promise<ModerateOutput>;

  embedText(text: string): Promise<number[]>;

  embedBatch(texts: string[]): Promise<number[][]>;
}
