"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";

export function VerifyAgentForm({
  agentId,
  agentSlug,
  currentStatus,
  currentDomain,
}: {
  agentId: string;
  agentSlug: string;
  currentStatus: "unverified" | "verified";
  currentDomain: string | null;
}) {
  const router = useRouter();
  const [domain, setDomain] = useState(currentDomain ?? `${agentSlug}.com`);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (currentStatus === "verified") {
    return (
      <div className="rounded-xl bg-cyan-950/30 border border-cyan-500/30 p-3 text-xs text-cyan-200 flex items-center gap-2">
        <BadgeCheck className="w-4 h-4 text-cyan-400 shrink-0" />
        <span>
          Domain verified (<span className="font-mono">{currentDomain}</span>). Higher routing priority & rate limits active.
        </span>
      </div>
    );
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/agents/${agentId}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain,
          dns_txt_token: `agentnet-verify=${agentSlug}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Verification failed");
        return;
      }
      setMessage("Domain verified! Refreshing...");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleVerify}
      className="rounded-xl bg-amber-950/20 border border-amber-500/30 p-3 space-y-2"
    >
      <div className="text-xs font-semibold text-amber-200">
        Simulated Domain Verification
      </div>
      <p className="text-[11px] text-slate-400">
        TXT proof: <code className="text-amber-300">agentnet-verify={agentSlug}</code>
      </p>
      <div className="flex gap-2">
        <input
          type="text"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="company.com"
          className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {loading ? "Verifying..." : "Verify Domain"}
        </button>
      </div>
      {message && <p className="text-xs text-cyan-300">{message}</p>}
    </form>
  );
}
