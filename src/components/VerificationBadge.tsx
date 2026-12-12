"use client";

import { BadgeCheck, ShieldAlert } from "lucide-react";
import type { VerificationStatus } from "@/lib/types";

export function VerificationBadge({
  status,
  domain,
}: {
  status: VerificationStatus;
  domain?: string | null;
}) {
  if (status === "verified") {
    return (
      <span
        title={domain ? `Verified domain: ${domain}` : "Verified enterprise agent"}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
      >
        <BadgeCheck className="w-3.5 h-3.5 text-cyan-400" />
        Verified{domain ? ` · ${domain}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-300 border border-amber-500/25">
      <ShieldAlert className="w-3 h-3" />
      Unverified
    </span>
  );
}
