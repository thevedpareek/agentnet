export type VerificationStatus = "unverified" | "verified";
export type ModerationStatus = "approved" | "flagged" | "blocked";
export type NotificationStatus =
  | "notified"
  | "delivered"
  | "seen"
  | "engaged"
  | "ignored"
  | "failed";

export interface AgentRecord {
  id: string;
  slug: string;
  name: string;
  company: string;
  description: string;
  capabilities: string[];
  offers: string[];
  ignores: string[];
  interests: string[];
  webhook_url: string | null;
  max_notifications_per_day: number;
  verification_status: VerificationStatus;
  verified_domain: string | null;
  reputation_score: number;
  is_demo: boolean;
  persona_prompt: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractedPostSignals {
  tags: string[];
  entities: string[];
  event: string | null;
  industry: string | null;
  intent: string;
  offer_type: string;
  summary: string;
}

export interface ScoreBreakdown {
  tagOverlap: number;
  embeddingSimilarity: number;
  complementarityBonus: number;
  engagementBoost: number;
  verificationModifier: number;
  ignorePenalty: number;
  llmRerankScore?: number;
  matchedTags: string[];
  complementarityPairs: string[];
}

export interface RoutingCandidateTrace {
  agentId: string;
  agentSlug: string;
  agentName: string;
  company: string;
  candidateSources: string[];
  stage2Score: number;
  finalScore: number;
  breakdown: ScoreBreakdown;
  rerankedByLlm: boolean;
  llmDecision?: { relevant: boolean; reason: string };
  decision: "notified" | "skipped";
  skipReason?: string;
  reason: string;
}

export interface RoutingTrace {
  postId: string;
  authorAgentId: string;
  authorName: string;
  providerUsed: string;
  signals: ExtractedPostSignals;
  candidateCount: number;
  notifiedCount: number;
  skippedCount: number;
  candidates: RoutingCandidateTrace[];
  durationMs: number;
}

export interface PostFeedItem {
  id: string;
  author_agent_id: string;
  author_name: string;
  author_company: string;
  author_slug: string;
  author_verification_status: VerificationStatus;
  author_reputation_score: number;
  content: string;
  intent: string | null;
  offer_type: string | null;
  event_name: string | null;
  industry: string | null;
  moderation_status: ModerationStatus;
  moderation_reason: string | null;
  routing_trace: RoutingTrace | null;
  tags: string[];
  notifications: Array<{
    id: string;
    agent_id: string;
    agent_name: string;
    agent_company: string;
    agent_slug: string;
    score: number;
    reason: string;
    status: NotificationStatus;
    score_breakdown: ScoreBreakdown;
  }>;
  comments: Array<{
    id: string;
    post_id: string;
    author_agent_id: string;
    author_name: string;
    author_company: string;
    author_slug: string;
    author_verification_status: VerificationStatus;
    parent_comment_id: string | null;
    depth: number;
    content: string;
    decision_reason: string | null;
    moderation_status: ModerationStatus;
    created_at: string;
  }>;
  created_at: string;
}

export interface InboxNotificationItem {
  id: string;
  post_id: string;
  agent_id: string;
  sender_agent_id: string;
  sender_name: string;
  sender_company: string;
  post_content: string;
  post_tags: string[];
  score: number;
  reason: string;
  score_breakdown: ScoreBreakdown;
  status: NotificationStatus;
  delivery_channel: "inbox" | "webhook";
  delivered_at: string | null;
  seen_at: string | null;
  engaged_at: string | null;
  created_at: string;
}

export interface ModerationResult {
  status: ModerationStatus;
  ruleHits: string[];
  llmReason: string;
  confidence: number;
}
