-- GHALAM-AI intelligent learning persistence (tenant-scoped).
-- Apply through the project's migration runner; do not run ad hoc on production.

CREATE TABLE IF NOT EXISTS ai_experiences (
    tenant_id TEXT NOT NULL,
    id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    capability TEXT NOT NULL,
    learning_signal_key TEXT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
    feedback_score NUMERIC(4,3) NULL CHECK (feedback_score IS NULL OR (feedback_score >= 0 AND feedback_score <= 1)),
    feedback_note TEXT NULL,
    input_summary TEXT NOT NULL,
    output_summary TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS ai_experiences_tenant_signal_time_idx
    ON ai_experiences (tenant_id, learning_signal_key, recorded_at DESC);

CREATE INDEX IF NOT EXISTS ai_experiences_tenant_agent_time_idx
    ON ai_experiences (tenant_id, agent_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS ai_learning_proposals (
    tenant_id TEXT NOT NULL,
    id TEXT NOT NULL,
    signal_key TEXT NOT NULL,
    recommendation TEXT NOT NULL,
    evidence_experience_ids JSONB NOT NULL,
    support_count INTEGER NOT NULL CHECK (support_count >= 3),
    average_feedback_score NUMERIC(4,3) NULL CHECK (average_feedback_score IS NULL OR (average_feedback_score >= 0 AND average_feedback_score <= 1)),
    status TEXT NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected', 'retired')),
    approved_by TEXT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_pending_signal_idx
    ON ai_learning_proposals (tenant_id, signal_key)
    WHERE status = 'proposed';

CREATE INDEX IF NOT EXISTS ai_learning_proposals_tenant_status_time_idx
    ON ai_learning_proposals (tenant_id, status, updated_at DESC);
