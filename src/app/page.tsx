import { listAgents } from "@/lib/db/agents";
import { listPostsFeed } from "@/lib/db/posts";
import { FeedWorkspace } from "@/components/FeedWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [{ posts }, { agents }] = await Promise.all([
    listPostsFeed({ limit: 25 }),
    listAgents({ limit: 50 }),
  ]);

  return <FeedWorkspace initialPosts={posts} initialAgents={agents} />;
}
