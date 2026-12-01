CREATE TABLE ai_consents (
  user_id uuid PRIMARY KEY REFERENCES app_user(id),
  policy_version text NOT NULL,
  accepted_at timestamptz,
  withdrawn_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((accepted_at IS NOT NULL AND withdrawn_at IS NULL)
    OR (accepted_at IS NULL AND withdrawn_at IS NOT NULL))
);

ALTER TABLE analysis_versions
  ADD COLUMN requested_model_id text,
  ADD COLUMN response_model_id text,
  ADD COLUMN image_detail text,
  ADD COLUMN prompt_version text,
  ADD COLUMN price_version text,
  ADD COLUMN provider_request_id text,
  ADD COLUMN input_tokens integer,
  ADD COLUMN cached_input_tokens integer,
  ADD COLUMN output_tokens integer,
  ADD COLUMN reasoning_tokens integer,
  ADD COLUMN estimated_cost_usd numeric(12, 8),
  ADD COLUMN actual_cost_usd numeric(12, 8),
  ADD COLUMN error_code text,
  ADD COLUMN started_at timestamptz;

CREATE TABLE ai_analysis_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_id uuid NOT NULL,
  analysis_version_id uuid NOT NULL UNIQUE,
  photo_upload_item_id uuid NOT NULL REFERENCES upload_items(id),
  consent_policy_version text NOT NULL,
  idempotency_key text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','dispatched','processing','completed','failed','blocked')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id),
  FOREIGN KEY (analysis_version_id, user_id) REFERENCES analysis_versions(id, user_id),
  UNIQUE (user_id, idempotency_key, photo_id)
);
CREATE INDEX ai_analysis_jobs_pending ON ai_analysis_jobs (available_at) WHERE state IN ('queued','dispatched','processing');
CREATE INDEX ai_analysis_jobs_owner ON ai_analysis_jobs (user_id, created_at DESC);

CREATE TABLE ai_capacity_slots (
  slot smallint PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
  holder uuid REFERENCES ai_analysis_jobs(id),
  lease_until timestamptz
);
INSERT INTO ai_capacity_slots (slot) VALUES (1),(2),(3);
