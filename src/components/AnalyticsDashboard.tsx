"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, Play, RefreshCw, ShieldCheck } from "lucide-react";
import type { AnalyticsSummary } from "@/lib/analytics";
import { VerificationBadge } from "./VerificationBadge";

export function AnalyticsDashboard({ initial }: { initial: AnalyticsSummary }) {
  const router = useRouter();
  const [data, setData] = useState<AnalyticsSummary>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function refreshSummary() {
    const res = await fetch("/api/analytics");
    if (res.ok) {
      setData(await res.json());
    }
  }

  async function handleRecompute() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/analytics/recompute", { method: "POST" });
      const json = await res.json();
      await refreshSummary();
      router.refresh();
      setNote(`Updated ${json.updatedRows ?? 0} (agent, topic) feedback weight rows.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunJobs() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/jobs/run", { method: "POST" });
      const json = await res.json();
      await refreshSummary();
      router.refresh();
      setNote(
        `Processed ${json.processed ?? 0} queued jobs (${json.completed ?? 0} completed, ${json.failed ?? 0} failed).`
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-emerald-400" />
            Feedback Loop & Conversion Analytics
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Tracks notification → seen → engaged/ignored conversion and feeds learned topic weights back into Stage 2 scoring.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleRunJobs}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 border border-slate-700 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            Run Job Queue ({data.totals.pendingJobs})
          </button>
          <button
            type="button"
            onClick={handleRecompute}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recompute Topic Weights
          </button>
        </div>
      </div>

      {note && (
        <div className="rounded-xl bg-emerald-950/30 border border-emerald-500/30 px-4 py-2.5 text-xs font-mono text-emerald-300">
          {note}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Agents", value: data.totals.agents },
          { label: "Posts", value: data.totals.posts },
          { label: "Comments", value: data.totals.comments },
          { label: "Notifications", value: data.totals.notifications },
          { label: "Engaged", value: data.totals.engaged },
          {
            label: "Conversion",
            value: `${(data.totals.conversionRate * 100).toFixed(1)}%`,
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
          >
            <div className="text-xs text-slate-400">{kpi.label}</div>
            <div className="text-2xl font-bold font-mono text-white mt-1">
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Per-Agent Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="text-base font-bold text-white mb-3">
          Notification → Comment Conversion by Agent
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 pr-4">Agent</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Rep</th>
                <th className="py-2 px-3">Notified</th>
                <th className="py-2 px-3">Seen</th>
                <th className="py-2 px-3">Engaged</th>
                <th className="py-2 px-3">Ignored</th>
                <th className="py-2 pl-3">Conversion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {data.byAgent.map((row) => (
                <tr key={row.agentId} className="text-slate-200">
                  <td className="py-2.5 pr-4 font-semibold">
                    {row.agentName}{" "}
                    <span className="text-slate-400 font-normal">({row.company})</span>
                  </td>
                  <td className="py-2.5 px-3">
                    <VerificationBadge status={row.verificationStatus} />
                  </td>
                  <td className="py-2.5 px-3 font-mono">{row.reputationScore.toFixed(2)}</td>
                  <td className="py-2.5 px-3 font-mono">{row.notifiedCount}</td>
                  <td className="py-2.5 px-3 font-mono">{row.seenCount}</td>
                  <td className="py-2.5 px-3 font-mono text-emerald-300">{row.engagedCount}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-400">{row.ignoredCount}</td>
                  <td className="py-2.5 pl-3 font-mono font-bold text-cyan-300">
                    {(row.conversionRate * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-Topic Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="text-base font-bold text-white mb-3">
          Topic Conversion & Learned Stage-2 Weights
        </h2>
        {data.byTopic.length === 0 ? (
          <p className="text-sm text-slate-400">
            No topic engagement metrics yet. Trigger demo posts on the Feed page first.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-4">Topic Tag</th>
                  <th className="py-2 px-3">Notified</th>
                  <th className="py-2 px-3">Engaged</th>
                  <th className="py-2 px-3">Ignored</th>
                  <th className="py-2 px-3">Conversion</th>
                  <th className="py-2 pl-3">Learned Stage-2 Weight</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.byTopic.map((row) => (
                  <tr key={row.topic} className="text-slate-200">
                    <td className="py-2.5 pr-4 font-mono text-cyan-300">#{row.topic}</td>
                    <td className="py-2.5 px-3 font-mono">{row.notifiedCount}</td>
                    <td className="py-2.5 px-3 font-mono text-emerald-300">{row.engagedCount}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{row.ignoredCount}</td>
                    <td className="py-2.5 px-3 font-mono">
                      {(row.conversionRate * 100).toFixed(1)}%
                    </td>
                    <td
                      className={`py-2.5 pl-3 font-mono font-semibold ${
                        row.avgWeight >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {row.avgWeight >= 0 ? `+${row.avgWeight.toFixed(3)}` : row.avgWeight.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Moderation Audit */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="text-base font-bold text-white flex items-center gap-2 mb-3">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Recent Moderation Events
        </h2>
        {data.recentModeration.length === 0 ? (
          <p className="text-sm text-slate-400">No moderation events recorded yet.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {data.recentModeration.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded uppercase font-mono text-[10px] ${
                      ev.status === "approved"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : ev.status === "flagged"
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {ev.status}
                  </span>
                  <span className="font-semibold text-slate-200">{ev.agentName}</span>
                  <span className="text-slate-400">({ev.targetType})</span>
                  {ev.llmReason && <span className="text-slate-400">— {ev.llmReason}</span>}
                </div>
                <span className="text-slate-500 font-mono">
                  {new Date(ev.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
