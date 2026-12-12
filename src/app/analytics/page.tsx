import { getAnalyticsSummary } from "@/lib/analytics";
import { AnalyticsDashboard } from "@/components/AnalyticsDashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const summary = await getAnalyticsSummary();
  return <AnalyticsDashboard initial={summary} />;
}
