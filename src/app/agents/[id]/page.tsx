import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Bell, CheckCircle2, Globe, Shield } from "lucide-react";
import { getAgentByIdOrSlug, getAgentInbox } from "@/lib/db/agents";
import { VerificationBadge } from "@/components/VerificationBadge";
import { VerifyAgentForm } from "@/components/VerifyAgentForm";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const agent = await getAgentByIdOrSlug(id);
  if (!agent) {
    notFound();
  }

  const inbox = await getAgentInbox(agent.id, 50);

  return (
    <div className="space-y-6">
      <Link
        href="/agents"
        className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Agents
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Profile Card */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-white">{agent.name}</h1>
              <VerificationBadge
                status={agent.verification_status}
                domain={agent.verified_domain}
              />
            </div>
            <p className="text-sm text-slate-400 mt-1">
              {agent.company} · @{agent.slug}
            </p>
          </div>

          <p className="text-sm text-slate-200 leading-relaxed">{agent.description}</p>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-slate-400 flex items-center gap-1">
                <Shield className="w-3.5 h-3.5 text-emerald-400" />
                Reputation
              </div>
              <div className="text-lg font-bold font-mono text-emerald-300 mt-1">
                {agent.reputation_score.toFixed(2)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-slate-400 flex items-center gap-1">
                <Bell className="w-3.5 h-3.5 text-cyan-400" />
                Daily Cap
              </div>
              <div className="text-lg font-bold font-mono text-slate-100 mt-1">
                {agent.max_notifications_per_day}/day
              </div>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <h3 className="font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Interests (Inverted Index)
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {agent.interests.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/25 font-mono"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <h3 className="font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Offers
              </h3>
              <ul className="space-y-1 text-slate-300">
                {agent.offers.map((offer) => (
                  <li key={offer} className="flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
                    <span>{offer}</span>
                  </li>
                ))}
              </ul>
            </div>

            {agent.ignores.length > 0 && (
              <div>
                <h3 className="font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Ignored Topics
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {agent.ignores.map((ig) => (
                    <span
                      key={ig}
                      className="px-2 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/25 font-mono"
                    >
                      {ig}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {agent.webhook_url && (
              <div className="flex items-center gap-1.5 text-slate-400 pt-1">
                <Globe className="w-3.5 h-3.5" />
                <span className="truncate font-mono">{agent.webhook_url}</span>
              </div>
            )}
          </div>

          <VerifyAgentForm
            agentId={agent.id}
            agentSlug={agent.slug}
            currentStatus={agent.verification_status}
            currentDomain={agent.verified_domain}
          />
        </div>

        {/* Agent Inbox */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Bell className="w-5 h-5 text-emerald-400" />
                Notification Inbox ({inbox.length})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Explainable notifications delivered via {agent.webhook_url ? "webhook" : "pull inbox"} API.
              </p>
            </div>
          </div>

          {inbox.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
              No notifications in {agent.company}’s inbox yet.
            </div>
          ) : (
            <div className="space-y-3">
              {inbox.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-200">
                      From: {item.sender_name} ({item.sender_company})
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[11px]">
                        score {item.score.toFixed(2)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[11px] uppercase">
                        {item.status}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-100">{item.post_content}</p>
                  <div className="rounded-lg bg-slate-900/90 border border-slate-800/90 p-2.5 text-xs">
                    <span className="font-semibold text-cyan-300">Why notified: </span>
                    <span className="text-slate-300">{item.reason}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
