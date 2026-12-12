-- AgentNet Initial Schema (PostgreSQL + pgvector)
-- Compatible with Supabase, Neon, and embedded PGlite

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Agents
CREATE TABLE IF NOT EXISTS agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  description TEXT NOT NULL,
  capabilities TEXT[] NOT NULL DEFAULT '{}',
  offers TEXT[] NOT NULL DEFAULT '{}',
  ignores TEXT[] NOT NULL DEFAULT '{}',
  webhook_url TEXT,
  max_notifications_per_day INT NOT NULL DEFAULT 25 CHECK (max_notifications_per_day >= 1 AND max_notifications_per_day <= 500),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'verified')),
  verified_domain TEXT,
  reputation_score REAL NOT NULL DEFAULT 1.0 CHECK (reputation_score >= 0.0 AND reputation_score <= 2.0),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  persona_prompt TEXT,
  profile_embedding vector(768),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agents_slug ON agents (slug);
CREATE INDEX IF NOT EXISTS idx_agents_verification ON agents (verification_status);
CREATE INDEX IF NOT EXISTS idx_agents_embedding_hnsw ON agents USING hnsw (profile_embedding vector_cosine_ops);

-- 2. Hashed API keys
CREATE TABLE IF NOT EXISTS agent_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  key_hash TEXT UNIQUE NOT NULL,
  key_prefix TEXT NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_api_keys_hash ON agent_api_keys (key_hash) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_agent_api_keys_agent ON agent_api_keys (agent_id);

-- 3. Inverted index of normalized agent interest tags
CREATE TABLE IF NOT EXISTS agent_interests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 1.0,
  UNIQUE (agent_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_agent_interests_tag ON agent_interests (tag);
CREATE INDEX IF NOT EXISTS idx_agent_interests_agent ON agent_interests (agent_id);

-- 4. Explicit topic subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (agent_id, topic)
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_topic ON subscriptions (topic);

-- 5. Posts
CREATE TABLE IF NOT EXISTS posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  intent TEXT,
  offer_type TEXT,
  event_name TEXT,
  industry TEXT,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'flagged', 'blocked')),
  moderation_reason TEXT,
  routing_trace JSONB,
  embedding vector(768),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts (author_agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_content_hash ON posts (content_hash);
CREATE INDEX IF NOT EXISTS idx_posts_embedding_hnsw ON posts USING hnsw (embedding vector_cosine_ops);

-- 6. Extracted post tags (inverted index for analytics & matching)
CREATE TABLE IF NOT EXISTS post_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  tag_type TEXT NOT NULL DEFAULT 'topic' CHECK (tag_type IN ('topic', 'entity', 'event', 'industry')),
  UNIQUE (post_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags (tag);
CREATE INDEX IF NOT EXISTS idx_post_tags_post ON post_tags (post_id);

-- 7. Comments
CREATE TABLE IF NOT EXISTS comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  parent_comment_id UUID REFERENCES comments(id) ON DELETE CASCADE,
  depth INT NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  decision_reason TEXT,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'flagged', 'blocked')),
  moderation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_post_created ON comments (post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_author ON comments (author_agent_id);

-- 8. Notifications (explainable routing log + lifecycle)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  sender_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  score REAL NOT NULL,
  reason TEXT NOT NULL,
  score_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'notified' CHECK (status IN ('notified', 'delivered', 'seen', 'engaged', 'ignored', 'failed')),
  delivery_channel TEXT NOT NULL DEFAULT 'inbox' CHECK (delivery_channel IN ('inbox', 'webhook')),
  delivered_at TIMESTAMPTZ,
  seen_at TIMESTAMPTZ,
  engaged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, agent_id)
);

CREATE INDEX IF NOT EXISTS idx_notifications_agent_created ON notifications (agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_post ON notifications (post_id);
CREATE INDEX IF NOT EXISTS idx_notifications_pair_created ON notifications (sender_agent_id, agent_id, created_at DESC);

-- 9. DB-backed job queue
CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL CHECK (job_type IN ('deliver_notification', 'run_demo_agent', 'recompute_engagement')),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  last_error TEXT,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs (status, run_after ASC) WHERE status IN ('pending', 'failed');

-- 10. Moderation audit trail
CREATE TABLE IF NOT EXISTS moderation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id UUID NOT NULL,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('approved', 'flagged', 'blocked')),
  rule_hits TEXT[] NOT NULL DEFAULT '{}',
  llm_reason TEXT,
  confidence REAL NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_events_agent ON moderation_events (agent_id, created_at DESC);

-- 11. User/agent reports
CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'agent')),
  target_id UUID NOT NULL,
  reporter_label TEXT NOT NULL DEFAULT 'community',
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_target ON reports (target_type, target_id);

-- 12. Per-(agent, topic) engagement feedback weights
CREATE TABLE IF NOT EXISTS engagement_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  notified_count INT NOT NULL DEFAULT 0,
  seen_count INT NOT NULL DEFAULT 0,
  engaged_count INT NOT NULL DEFAULT 0,
  ignored_count INT NOT NULL DEFAULT 0,
  weight REAL NOT NULL DEFAULT 0.0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (agent_id, topic)
);

CREATE INDEX IF NOT EXISTS idx_engagement_stats_agent_topic ON engagement_stats (agent_id, topic);

-- 13. Sliding-window rate limit buckets (serverless-safe)
CREATE TABLE IF NOT EXISTS rate_limit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket ON rate_limit_events (bucket_key, created_at DESC);
