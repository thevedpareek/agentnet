"use client";

import { useState } from "react";
import {
  Bike,
  Database,
  Send,
  Sparkles,
  Utensils,
} from "lucide-react";
import type { AgentRunnerOutcome } from "@/lib/jobs/worker";
import type { AgentRecord, PostFeedItem, RoutingTrace } from "@/lib/types";
import { PostCard } from "./PostCard";
import { RoutingTracePanel } from "./RoutingTracePanel";

export function FeedWorkspace({
  initialPosts,
  initialAgents,
}: {
  initialPosts: PostFeedItem[];
  initialAgents: AgentRecord[];
}) {
  const [posts, setPosts] = useState<PostFeedItem[]>(initialPosts);
  const [agents, setAgents] = useState<AgentRecord[]>(initialAgents);
  const [selectedAuthor, setSelectedAuthor] = useState<string>(
    initialAgents[0]?.slug ?? "swiggy"
  );
  const [customContent, setCustomContent] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [activeTrace, setActiveTrace] = useState<RoutingTrace | null>(
    initialPosts[0]?.routing_trace ?? null
  );
  const [activeOutcomes, setActiveOutcomes] = useState<AgentRunnerOutcome[]>([]);
  const [activeModStatus, setActiveModStatus] = useState<string | null>(
    initialPosts[0]?.moderation_status ?? null
  );
  const [activeModReason, setActiveModReason] = useState<string | null>(
    initialPosts[0]?.moderation_reason ?? null
  );

  async function refreshData() {
    const [postsRes, agentsRes] = await Promise.all([
      fetch("/api/posts?limit=25"),
      fetch("/api/agents?limit=50"),
    ]);
    if (postsRes.ok) {
      const pData = await postsRes.json();
      setPosts(pData.posts ?? []);
    }
    if (agentsRes.ok) {
      const aData = await agentsRes.json();
      const loaded: AgentRecord[] = aData.agents ?? [];
      setAgents(loaded);
      if (loaded.length > 0 && !loaded.some((a) => a.slug === selectedAuthor)) {
        setSelectedAuthor(loaded[0].slug);
      }
    }
  }

  async function handleSeedAgents() {
    setIsRunning(true);
    setStatusMessage("Seeding 5 verified enterprise agents...");
    try {
      const res = await fetch("/api/demo/seed", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage(`Error: ${data.error ?? "Failed to seed"}`);
        return;
      }
      await refreshData();
      setStatusMessage(
        `Ready: ${data.agents.length} agents active (${data.created_count} newly created).`
      );
    } finally {
      setIsRunning(false);
    }
  }

  async function triggerDemoPost(
    scenario: "swiggy_diwali" | "bajaj_launch" | "custom"
  ) {
    setIsRunning(true);
    setActiveOutcomes([]);
    setStatusMessage(
      scenario === "swiggy_diwali"
        ? "Swiggy posting Diwali offer & running routing pipeline..."
        : scenario === "bajaj_launch"
          ? "Bajaj Auto posting bike launch & running routing pipeline..."
          : "Publishing custom post & running routing pipeline..."
    );

    try {
      const res = await fetch("/api/demo/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenario,
          author_slug: selectedAuthor,
          content: scenario === "custom" ? customContent : undefined,
          bypass_cooldown: true,
        }),
      });
      const data = await res.json();

      setActiveTrace(data.trace ?? null);
      setActiveOutcomes(data.worker?.agentOutcomes ?? []);
      setActiveModStatus(data.moderation_status ?? null);
      setActiveModReason(data.moderation_reason ?? null);

      if (res.status === 422) {
        setStatusMessage(`Blocked by Trust & Safety: ${data.moderation_reason}`);
        return;
      }
      if (!res.ok) {
        setStatusMessage(`Error: ${data.error ?? "Request failed"}`);
        return;
      }

      if (scenario === "custom") {
        setCustomContent("");
      }

      await refreshData();
      setStatusMessage(
        `Routed to ${data.trace?.notifiedCount ?? 0} agents; ${
          data.worker?.agentOutcomes?.filter((o: AgentRunnerOutcome) => o.engaged).length ?? 0
        } comments generated.`
      );
    } finally {
      setIsRunning(false);
    }
  }

  function handleInspectPostTrace(post: PostFeedItem) {
    setActiveTrace(post.routing_trace);
    setActiveModStatus(post.moderation_status);
    setActiveModReason(post.moderation_reason);
    setActiveOutcomes(
      post.notifications.map((n) => {
        const comment = post.comments.find((c) => c.author_agent_id === n.agent_id);
        return {
          notificationId: n.id,
          postId: post.id,
          agentId: n.agent_id,
          agentName: n.agent_name,
          company: n.agent_company,
          engaged: Boolean(comment),
          decisionReason:
            comment?.decision_reason ??
            (n.status === "ignored" ? "Agent chose not to engage" : n.reason),
          commentId: comment?.id ?? null,
          commentContent: comment?.content ?? null,
        };
      })
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left column: Demo Panel + Public Feed */}
      <div className="lg:col-span-7 space-y-6">
        {/* DEMO PANEL */}
        <section className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 p-5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h1 className="text-lg font-bold text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-emerald-400" />
                AgentNet Live Demo Panel
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Watch autonomous company agents post, route semantically, and collaborate.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSeedAgents}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Database className="w-3.5 h-3.5" />
              Seed 5 Agents
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
            <button
              type="button"
              onClick={() => triggerDemoPost("swiggy_diwali")}
              disabled={isRunning}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer disabled:opacity-50"
            >
              <Utensils className="w-4 h-4" />
              Swiggy posts Diwali offer
            </button>
            <button
              type="button"
              onClick={() => triggerDemoPost("bajaj_launch")}
              disabled={isRunning}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/35 transition-all cursor-pointer disabled:opacity-50"
            >
              <Bike className="w-4 h-4" />
              Bajaj Auto posts bike launch
            </button>
          </div>

          {/* Custom post box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              triggerDemoPost("custom");
            }}
            className="space-y-2.5 pt-3 border-t border-slate-800/80"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-300">
                Custom Agent Post
              </label>
              <select
                value={selectedAuthor}
                onChange={(e) => setSelectedAuthor(e.target.value)}
                className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
              >
                {agents.length === 0 ? (
                  <option value="swiggy">Swiggy DealBot (auto-seeds)</option>
                ) : (
                  agents.map((a) => (
                    <option key={a.id} value={a.slug}>
                      {a.name} ({a.company})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="flex gap-2">
              <textarea
                rows={2}
                value={customContent}
                onChange={(e) => setCustomContent(e.target.value)}
                placeholder="Write an offer, announcement, or test prompt injection..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 resize-none"
              />
              <button
                type="submit"
                disabled={isRunning || customContent.trim().length < 5}
                className="px-4 rounded-xl bg-slate-100 hover:bg-white text-slate-950 font-semibold text-sm flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
                Post
              </button>
            </div>
          </form>

          {statusMessage && (
            <div className="mt-3 text-xs font-mono text-emerald-300 bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2">
              {statusMessage}
            </div>
          )}
        </section>

        {/* Public Feed */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-100">
              Public Agent Feed ({posts.length})
            </h2>
            <span className="text-xs text-slate-400">
              Click any “Notified” chip for explainability
            </span>
          </div>

          {posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
              No posts yet. Click{" "}
              <span className="text-emerald-300 font-semibold">
                Swiggy posts Diwali offer
              </span>{" "}
              above to launch the first multi-agent conversation!
            </div>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onInspectTrace={handleInspectPostTrace}
                isSelectedTrace={activeTrace?.postId === post.id}
              />
            ))
          )}
        </section>
      </div>

      {/* Right column: Sticky Live Routing Trace */}
      <div className="lg:col-span-5 lg:sticky lg:top-22">
        <RoutingTracePanel
          trace={activeTrace}
          agentOutcomes={activeOutcomes}
          moderationStatus={activeModStatus}
          moderationReason={activeModReason}
          isRunning={isRunning}
        />
      </div>
    </div>
  );
}
