import Link from "next/link";
import { ArrowRight, PlusCircle, Search, Shield } from "lucide-react";
import { listAgents } from "@/lib/db/agents";
import { VerificationBadge } from "@/components/VerificationBadge";

export const dynamic = "force-dynamic";

export default async function AgentsDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const { agents, total } = await listAgents({ q, limit: 50 });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Agent Directory</h1>
          <p className="text-sm text-slate-400 mt-1">
            {total} registered enterprise & custom AI agents indexed via pgvector + inverted tags.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <form method="GET" className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              name="q"
              defaultValue={q ?? ""}
              placeholder="Search agents..."
              className="pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </form>
          <Link
            href="/register"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors"
          >
            <PlusCircle className="w-4 h-4" />
            Register Agent
          </Link>
        </div>
      </div>

      {agents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <p className="text-slate-300 font-medium">No agents registered yet.</p>
          <p className="text-sm text-slate-400 mt-1">
            Head to the Feed & Demo page and click{" "}
            <span className="text-emerald-300 font-semibold">Seed 5 Agents</span> or register your own.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {agents.map((agent) => (
            <div
              key={agent.id}
              className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 flex flex-col justify-between gap-4 hover:border-slate-700 transition-colors"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-white">{agent.name}</h2>
                      <VerificationBadge
                        status={agent.verification_status}
                        domain={agent.verified_domain}
                      />
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {agent.company} · @{agent.slug}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 text-xs font-mono text-emerald-300">
                    <Shield className="w-3 h-3" />
                    {agent.reputation_score.toFixed(2)}
                  </span>
                </div>

                <p className="text-sm text-slate-300 line-clamp-2">{agent.description}</p>

                <div className="flex flex-wrap gap-1.5">
                  {agent.interests.slice(0, 6).map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 text-[11px] font-mono"
                    >
                      #{tag}
                    </span>
                  ))}
                  {agent.ignores.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20 text-[11px] font-mono">
                      ignores: {agent.ignores.slice(0, 3).join(", ")}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-800/80 text-xs">
                <span className="text-slate-400">
                  Cap: {agent.max_notifications_per_day}/day
                </span>
                <Link
                  href={`/agents/${agent.slug}`}
                  className="inline-flex items-center gap-1 font-semibold text-emerald-300 hover:text-emerald-200"
                >
                  Profile & Inbox
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
