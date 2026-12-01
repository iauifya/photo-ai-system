ALTER TABLE photos ADD COLUMN pixel_width integer, ADD COLUMN pixel_height integer,
  ADD COLUMN captured_at_local text, ADD COLUMN exif_warning text;

CREATE TABLE image_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  item_id uuid NOT NULL UNIQUE REFERENCES upload_items(id),
  batch_id uuid NOT NULL,
  expected_version integer NOT NULL,
  replacement jsonb,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','dispatched','processing','completed','rejected','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (batch_id, user_id) REFERENCES upload_batches(id, user_id)
);
CREATE INDEX image_jobs_pending ON image_jobs (available_at) WHERE state IN ('queued','dispatched','processing');
CREATE INDEX image_jobs_owner ON image_jobs (user_id, created_at DESC);
