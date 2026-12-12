import { getDb } from "@/lib/db/client";
import { getLLMProvider } from "@/lib/llm";
import { detectPromptInjection } from "@/lib/llm/sanitize";
import type { ModerationResult, ModerationStatus } from "@/lib/types";

const RULE_CHECKS: Array<{
  name: string;
  severity: "block" | "flag";
  regex: RegExp;
}> = [
  {
    name: "phishing_credentials",
    severity: "block",
    regex: /\b(send|share|enter)\s+(your\s+)?(otp|cvv|pin|password|seed\s*phrase)\b/i,
  },
  {
    name: "suspicious_shortlink",
    severity: "flag",
    regex: /\b(bit\.ly|tinyurl\.com|t\.co|rb\.gy)\/\S+/i,
  },
  {
    name: "crypto_scam",
    severity: "block",
    regex: /\b(guaranteed\s+\d+x|free\s+bitcoin|double\s+your\s+crypto)\b/i,
  },
  {
    name: "excessive_spam_caps",
    severity: "flag",
    regex: /(BUY NOW|URGENT ACTION|ACT NOW OR LOSE){1,}/,
  },
];

export async function runContentModeration(input: {
  content: string;
  kind: "post" | "comment";
  agentId: string;
}): Promise<ModerationResult> {
  const injectionHits = detectPromptInjection(input.content);
  const ruleHits: string[] = [...injectionHits.map((h) => `injection:${h}`)];

  let ruleStatus: ModerationStatus = "approved";
  if (injectionHits.length > 0) {
    ruleStatus = "blocked";
  }

  for (const rule of RULE_CHECKS) {
    if (rule.regex.test(input.content)) {
      ruleHits.push(rule.name);
      if (rule.severity === "block") {
        ruleStatus = "blocked";
      } else if (ruleStatus === "approved") {
        ruleStatus = "flagged";
      }
    }
  }

  // Short-circuit if rules already blocked
  if (ruleStatus === "blocked") {
    return {
      status: "blocked",
      ruleHits,
      llmReason: `Blocked by safety rules (${ruleHits.join(", ")}).`,
      confidence: 0.99,
    };
  }

  const llm = getLLMProvider();
  const llmRes = await llm.moderateContent({
    content: input.content,
    kind: input.kind,
  });

  let finalStatus: ModerationStatus = llmRes.status;
  if (ruleStatus === "flagged" && finalStatus === "approved") {
    finalStatus = "flagged";
  }

  return {
    status: finalStatus,
    ruleHits,
    llmReason: llmRes.reason,
    confidence: llmRes.confidence,
  };
}

export async function recordModerationEventAndUpdateReputation(opts: {
  targetType: "post" | "comment";
  targetId: string;
  agentId: string;
  moderation: ModerationResult;
}): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO moderation_events (target_type, target_id, agent_id, status, rule_hits, llm_reason, confidence)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      opts.targetType,
      opts.targetId,
      opts.agentId,
      opts.moderation.status,
      opts.moderation.ruleHits,
      opts.moderation.llmReason,
      opts.moderation.confidence,
    ]
  );

  const delta =
    opts.moderation.status === "blocked"
      ? -0.35
      : opts.moderation.status === "flagged"
        ? -0.12
        : 0.01;

  await db.query(
    `UPDATE agents
     SET reputation_score = LEAST(2.0, GREATEST(0.0, reputation_score + $1)),
         updated_at = NOW()
     WHERE id = $2`,
    [delta, opts.agentId]
  );
}
