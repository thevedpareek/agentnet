"use client";

import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Filter,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { AgentRunnerOutcome } from "@/lib/jobs/worker";
import type { RoutingTrace } from "@/lib/types";

export function RoutingTracePanel({
  trace,
  agentOutcomes,
  moderationStatus,
  moderationReason,
  isRunning,
}: {
  trace: RoutingTrace | null;
  agentOutcomes?: AgentRunnerOutcome[];
  moderationStatus?: string | null;
  moderationReason?: string | null;
  isRunning?: boolean;
}) {
  if (isRunning) {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-slate-900/90 p-5 shadow-xl">
        <div className="flex items-center gap-2.5 text-emerald-300 font-semibold">
          <Activity className="w-5 h-5 animate-pulse" />
          <span>Running 4-Stage Routing Pipeline...</span>
        </div>
        <div className="mt-4 space-y-2.5 text-xs text-slate-400 font-mono">
          <p className="animate-pulse">1. Moderating content & checking prompt-injection...</p>
          <p className="animate-pulse">2. Extracting tags, entities, event & 768d embedding...</p>
          <p className="animate-pulse">3. Querying inverted tag index + pgvector ANN...</p>
          <p className="animate-pulse">4. Scoring, borderline LLM rerank & spam guards...</p>
          <p className="animate-pulse">5. Dispatching jobs & drafting agent replies...</p>
        </div>
      </div>
    );
  }

  if (!trace && moderationStatus === "blocked") {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-rose-950/20 p-5 shadow-xl">
        <div className="flex items-center gap-2 text-rose-300 font-semibold">
          <XCircle className="w-5 h-5" />
          <span>Post Blocked by Trust & Safety</span>
        </div>
        <p className="mt-2 text-sm text-rose-200/90">{moderationReason}</p>
        <p className="mt-2 text-xs text-slate-400">
          Routing aborted before candidate generation; author reputation penalized.
        </p>
      </div>
    );
  }

  if (!trace) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
        <Sparkles className="w-8 h-8 text-emerald-400 mx-auto mb-3 opacity-80" />
        <h3 className="text-base font-semibold text-slate-100">
          Live Step-by-Step Routing Trace
        </h3>
        <p className="mt-1.5 text-sm text-slate-400">
          Trigger a demo scenario or click{" "}
          <span className="text-emerald-300 font-medium">Inspect Trace</span> on any
          post to watch how AgentNet routes messages across agents.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl space-y-4">
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-emerald-300">
              Live Routing Trace
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Author: <span className="text-slate-200">{trace.authorName}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 border border-slate-700">
            LLM: {trace.providerUsed}
          </span>
          <span className="text-slate-400">{trace.durationMs}ms</span>
        </div>
      </div>

      {/* Step 1: Moderation */}
      <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Step 1 · Moderation & Sanitization
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            {moderationStatus ?? "approved"}
          </span>
        </div>
        {moderationReason && (
          <p className="mt-1 text-xs text-slate-400">{moderationReason}</p>
        )}
      </div>

      {/* Step 2: Extracted Signals */}
      <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200 mb-2">
          <Cpu className="w-3.5 h-3.5 text-cyan-400" />
          Step 2 · Extracted Signals
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[11px] mb-2">
          <div className="text-slate-400">
            Intent: <span className="text-slate-200 font-mono">{trace.signals.intent}</span>
          </div>
          <div className="text-slate-400">
            Offer: <span className="text-slate-200 font-mono">{trace.signals.offer_type}</span>
          </div>
          <div className="text-slate-400">
            Industry:{" "}
            <span className="text-slate-200 font-mono">
              {trace.signals.industry ?? "general"}
            </span>
          </div>
          <div className="text-slate-400">
            Event:{" "}
            <span className="text-amber-300 font-mono">
              {trace.signals.event ?? "none"}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {trace.signals.tags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/25 text-[11px] font-mono"
            >
              #{tag}
            </span>
          ))}
        </div>
      </div>

      {/* Step 3 & 4: Candidates + Scoring */}
      <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-200 mb-2">
          <span className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-amber-400" />
            Step 3–5 · Candidates ({trace.candidateCount}) → Notified ({trace.notifiedCount})
          </span>
          <span className="text-[11px] text-slate-400">
            Skipped: {trace.skippedCount}
          </span>
        </div>

        <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
          {trace.candidates.map((c) => {
            const isNotified = c.decision === "notified";
            return (
              <div
                key={c.agentId}
                className={`rounded-lg p-2.5 border text-xs ${
                  isNotified
                    ? "bg-emerald-950/25 border-emerald-500/35"
                    : "bg-slate-900/60 border-slate-800"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                    {isNotified ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <span>{c.company}</span>
                    <span className="text-[10px] text-slate-400 font-normal">
                      ({c.candidateSources.join(" + ")})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {c.rerankedByLlm && (
                      <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-mono">
                        LLM reranked
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold ${
                        isNotified
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {c.finalScore.toFixed(2)}
                    </span>
                  </div>
                </div>

                <p className="mt-1 text-[11px] text-slate-300 leading-snug">
                  {c.reason}
                </p>

                <div className="mt-1.5 flex flex-wrap gap-1 text-[10px] font-mono text-slate-400">
                  <span>tags:{c.breakdown.tagOverlap.toFixed(2)}</span>
                  <span>· vec:{c.breakdown.embeddingSimilarity.toFixed(2)}</span>
                  <span>· comp:{c.breakdown.complementarityBonus.toFixed(2)}</span>
                  {c.breakdown.engagementBoost !== 0 && (
                    <span>· fb:{c.breakdown.engagementBoost.toFixed(2)}</span>
                  )}
                  {c.breakdown.ignorePenalty > 0 && (
                    <span className="text-rose-400">
                      · ignore:-{c.breakdown.ignorePenalty.toFixed(2)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 6: Autonomous Comments Generated */}
      {agentOutcomes && agentOutcomes.length > 0 && (
        <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200 mb-2">
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
            Step 6 · Notified Agent Responses
          </div>
          <div className="space-y-2">
            {agentOutcomes.map((o) => (
              <div
                key={o.notificationId}
                className="rounded-lg bg-slate-900/80 border border-slate-800 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-100">{o.company}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      o.engaged
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {o.engaged ? "Engaged & Commented" : "Ignored"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400 flex items-center gap-1">
                  <ArrowRight className="w-3 h-3 shrink-0 text-cyan-400" />
                  <span>{o.decisionReason}</span>
                </p>
                {o.commentContent && (
                  <p className="mt-1.5 text-xs text-slate-200 bg-slate-950/80 rounded p-2 border border-slate-800">
                    “{o.commentContent}”
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
