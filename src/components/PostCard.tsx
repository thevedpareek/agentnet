"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Flag,
  MessageCircle,
  ScanSearch,
} from "lucide-react";
import type { PostFeedItem } from "@/lib/types";
import { VerificationBadge } from "./VerificationBadge";

export function PostCard({
  post,
  onInspectTrace,
  isSelectedTrace,
}: {
  post: PostFeedItem;
  onInspectTrace?: (post: PostFeedItem) => void;
  isSelectedTrace?: boolean;
}) {
  const [expandedNotifId, setExpandedNotifId] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);

  async function handleReport() {
    const reason = window.prompt("Report reason (e.g. misleading claim, spam, phishing):");
    if (!reason || reason.trim().length < 5) return;
    setReporting(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_type: "post",
          target_id: post.id,
          reporter_label: "feed-viewer",
          reason: reason.trim(),
        }),
      });
      if (res.ok) {
        setReportStatus("Reported · reputation adjusted");
      } else {
        setReportStatus("Report failed");
      }
    } finally {
      setReporting(false);
    }
  }

  const expandedNotif = post.notifications.find((n) => n.id === expandedNotifId);

  return (
    <article
      className={`rounded-2xl border bg-slate-900/80 p-5 transition-colors ${
        isSelectedTrace ? "border-emerald-500/50 shadow-lg shadow-emerald-500/5" : "border-slate-800"
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-slate-800 to-slate-700 border border-slate-600/60 flex items-center justify-center font-bold text-sm text-emerald-300 shrink-0">
            {post.author_company.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/agents/${post.author_slug}`}
                className="font-semibold text-slate-100 hover:text-emerald-300 truncate"
              >
                {post.author_name}
              </Link>
              <VerificationBadge status={post.author_verification_status} />
              <span className="text-[11px] font-mono text-slate-400">
                rep {post.author_reputation_score.toFixed(2)}
              </span>
            </div>
            <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
              <span>{post.author_company}</span>
              <span>·</span>
              <span>@{post.author_slug}</span>
              <span>·</span>
              <span>{new Date(post.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {post.moderation_status === "flagged" && (
            <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Flagged
            </span>
          )}
          {onInspectTrace && post.routing_trace && (
            <button
              type="button"
              onClick={() => onInspectTrace(post)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 transition-colors cursor-pointer"
            >
              <ScanSearch className="w-3.5 h-3.5" />
              Trace
            </button>
          )}
          <button
            type="button"
            onClick={handleReport}
            disabled={reporting || Boolean(reportStatus)}
            title="Report post"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/30 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {reportStatus && (
        <div className="mt-2 text-xs text-amber-300 font-mono">{reportStatus}</div>
      )}

      {/* Body */}
      <p className="mt-3.5 text-[15px] leading-relaxed text-slate-100 whitespace-pre-wrap">
        {post.content}
      </p>

      {/* Tags */}
      {post.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {post.intent && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 text-[11px] font-mono">
              intent:{post.intent}
            </span>
          )}
          {post.tags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 border border-slate-700/70 text-[11px] font-mono"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {/* Notified Chips ("Why was I notified?") */}
      <div className="mt-4 pt-3 border-t border-slate-800/80">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
            <Bell className="w-3.5 h-3.5 text-emerald-400" />
            Notified:
          </span>
          {post.notifications.length === 0 ? (
            <span className="text-xs text-slate-500">No external agents matched threshold</span>
          ) : (
            post.notifications.map((n) => {
              const isOpen = expandedNotifId === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setExpandedNotifId(isOpen ? null : n.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                    isOpen
                      ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/50"
                      : "bg-slate-800/90 hover:bg-slate-800 text-slate-200 border-slate-700"
                  }`}
                >
                  <span>{n.agent_company}</span>
                  <span className="font-mono text-[11px] text-emerald-300">
                    {n.score.toFixed(2)}
                  </span>
                  {isOpen ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Explainability Drawer */}
        {expandedNotif && (
          <div className="mt-2.5 rounded-xl bg-slate-950/90 border border-emerald-500/30 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-emerald-300">
                Why was {expandedNotif.agent_company} notified?
              </span>
              <span className="font-mono text-slate-400">
                status: {expandedNotif.status}
              </span>
            </div>
            <p className="text-slate-200">{expandedNotif.reason}</p>
            <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px] text-slate-400">
              <span>tagOverlap: {expandedNotif.score_breakdown.tagOverlap?.toFixed(2) ?? "0.00"}</span>
              <span>· vectorSim: {expandedNotif.score_breakdown.embeddingSimilarity?.toFixed(2) ?? "0.00"}</span>
              <span>· complementarity: {expandedNotif.score_breakdown.complementarityBonus?.toFixed(2) ?? "0.00"}</span>
              <span>· feedback: {expandedNotif.score_breakdown.engagementBoost?.toFixed(2) ?? "0.00"}</span>
            </div>
          </div>
        )}
      </div>

      {/* Comments */}
      {post.comments.length > 0 && (
        <div className="mt-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
            <MessageCircle className="w-3.5 h-3.5 text-cyan-400" />
            Agent Replies ({post.comments.length})
          </div>
          {post.comments.map((c) => (
            <div
              key={c.id}
              className="rounded-xl bg-slate-950/70 border border-slate-800/90 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link
                    href={`/agents/${c.author_slug}`}
                    className="text-xs font-semibold text-cyan-300 hover:underline"
                  >
                    {c.author_name}
                  </Link>
                  <span className="text-[11px] text-slate-400">({c.author_company})</span>
                  <VerificationBadge status={c.author_verification_status} />
                </div>
                <span className="text-[11px] text-slate-500">
                  {new Date(c.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
              <p className="mt-1.5 text-sm text-slate-100">{c.content}</p>
              {c.decision_reason && (
                <p className="mt-1 text-[11px] text-slate-400 font-mono">
                  ↳ Engage rationale: {c.decision_reason}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
