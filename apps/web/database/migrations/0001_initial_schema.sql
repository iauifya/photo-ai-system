CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE upload_batch_status AS ENUM ('draft', 'uploading', 'processing', 'completed', 'failed', 'cancelled');
CREATE TYPE upload_item_status AS ENUM ('pending', 'authorized', 'uploaded', 'validating', 'accepted', 'rejected', 'failed');
CREATE TYPE photo_status AS ENUM ('active', 'deleting');
CREATE TYPE analysis_status AS ENUM ('not_requested', 'queued', 'processing', 'completed', 'failed', 'blocked');
CREATE TYPE review_status AS ENUM ('pending', 'candidate', 'confirmed', 'rejected');
CREATE TYPE tag_source AS ENUM ('standard', 'custom');
CREATE TYPE photo_tag_source AS ENUM ('ai', 'manual', 'batch');
CREATE TYPE location_source AS ENUM ('exif', 'reverse_geocode', 'manual');
CREATE TYPE recommendation_status AS ENUM ('candidate', 'accepted', 'rejected');
CREATE TYPE export_format AS ENUM ('json', 'csv');
CREATE TYPE export_status AS ENUM ('queued', 'processing', 'completed', 'failed', 'expired');
CREATE TYPE deletion_status AS ENUM ('previewed', 'confirmed', 'processing', 'completed', 'failed');
CREATE TYPE idempotency_status AS ENUM ('in_progress', 'completed', 'failed');

CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  NEW.version = OLD.version + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_identity text NOT NULL UNIQUE CHECK (char_length(account_identity) BETWEEN 1 AND 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE upload_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  status upload_batch_status NOT NULL DEFAULT 'draft',
  declared_item_count integer NOT NULL CHECK (declared_item_count BETWEEN 1 AND 100),
  declared_total_bytes bigint NOT NULL CHECK (declared_total_bytes BETWEEN 1 AND 2147483648),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (id, user_id)
);

CREATE TABLE upload_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  batch_id uuid NOT NULL,
  client_item_id text NOT NULL CHECK (char_length(client_item_id) BETWEEN 1 AND 128),
  original_filename text NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 512),
  declared_media_type text NOT NULL CHECK (declared_media_type IN ('image/jpeg', 'image/png', 'image/webp')),
  declared_bytes bigint NOT NULL CHECK (declared_bytes BETWEEN 1 AND 52428800),
  object_key text NOT NULL UNIQUE,
  status upload_item_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (batch_id, user_id) REFERENCES upload_batches(id, user_id),
  UNIQUE (batch_id, client_item_id)
);

CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  upload_item_id uuid UNIQUE REFERENCES upload_items(id),
  original_filename text NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 512),
  original_media_type text NOT NULL CHECK (original_media_type IN ('image/jpeg', 'image/png', 'image/webp')),
  original_bytes bigint NOT NULL CHECK (original_bytes BETWEEN 1 AND 52428800),
  original_object_key text NOT NULL UNIQUE,
  preview_object_key text UNIQUE,
  captured_at timestamptz,
  status photo_status NOT NULL DEFAULT 'active',
  analysis_status analysis_status NOT NULL DEFAULT 'not_requested',
  review_status review_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (id, user_id)
);

CREATE TABLE analysis_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 128),
  schema_version text NOT NULL CHECK (char_length(schema_version) BETWEEN 1 AND 128),
  vocabulary_version text NOT NULL CHECK (char_length(vocabulary_version) BETWEEN 1 AND 128),
  status analysis_status NOT NULL DEFAULT 'queued',
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (photo_id, version),
  UNIQUE (id, user_id),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id)
);

CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid REFERENCES app_user(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 64),
  source tag_source NOT NULL,
  vocabulary_version text,
  stable_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (
    (source = 'standard' AND owner_user_id IS NULL AND vocabulary_version IS NOT NULL AND stable_key IS NOT NULL)
    OR (source = 'custom' AND owner_user_id IS NOT NULL AND vocabulary_version IS NULL AND stable_key IS NULL)
  )
);

CREATE TABLE photo_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_id uuid NOT NULL,
  tag_id uuid NOT NULL REFERENCES tags(id),
  analysis_version_id uuid,
  source photo_tag_source NOT NULL,
  review_status review_status NOT NULL DEFAULT 'candidate',
  confidence numeric(4, 3) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  is_active boolean NOT NULL DEFAULT true,
  actor_user_id uuid REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (photo_id, tag_id, analysis_version_id, source),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id),
  FOREIGN KEY (analysis_version_id, user_id) REFERENCES analysis_versions(id, user_id)
);

CREATE UNIQUE INDEX photo_tags_active_once ON photo_tags (photo_id, tag_id) WHERE is_active;
CREATE UNIQUE INDEX tags_standard_vocabulary_idx ON tags (vocabulary_version, stable_key) WHERE source = 'standard';
CREATE UNIQUE INDEX tags_custom_name_idx ON tags (owner_user_id, lower(name), category) WHERE source = 'custom';

CREATE TABLE locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_id uuid NOT NULL,
  latitude numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  display_name text CHECK (char_length(display_name) <= 512),
  source location_source NOT NULL,
  provider text CHECK (char_length(provider) <= 128),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);

CREATE UNIQUE INDEX locations_one_active_per_photo ON locations (photo_id) WHERE is_active;

CREATE TABLE albums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  description text CHECK (char_length(description) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (id, user_id)
);

CREATE TABLE chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  album_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  narrative_intent text CHECK (char_length(narrative_intent) <= 2000),
  position integer NOT NULL CHECK (position >= 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (album_id, user_id) REFERENCES albums(id, user_id),
  UNIQUE (album_id, position),
  UNIQUE (id, user_id)
);

CREATE TABLE chapter_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  chapter_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (chapter_id, user_id) REFERENCES chapters(id, user_id),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id),
  UNIQUE (chapter_id, photo_id),
  UNIQUE (chapter_id, position)
);

CREATE TABLE chapter_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  chapter_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  analysis_version_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 2000),
  confidence numeric(4, 3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  status recommendation_status NOT NULL DEFAULT 'candidate',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (chapter_id, user_id) REFERENCES chapters(id, user_id),
  FOREIGN KEY (photo_id, user_id) REFERENCES photos(id, user_id),
  FOREIGN KEY (analysis_version_id, user_id) REFERENCES analysis_versions(id, user_id),
  UNIQUE (photo_id, chapter_id, analysis_version_id)
);

CREATE TABLE idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  operation text NOT NULL CHECK (char_length(operation) BETWEEN 1 AND 120),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  request_hash char(64) NOT NULL,
  status idempotency_status NOT NULL DEFAULT 'in_progress',
  resource_id uuid,
  response_status integer CHECK (response_status BETWEEN 100 AND 599),
  response_body jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (user_id, operation, idempotency_key)
);

CREATE TABLE export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  format export_format NOT NULL,
  schema_version text NOT NULL CHECK (schema_version = 'photo-metadata.v1'),
  scope_snapshot jsonb NOT NULL,
  actual_photo_count integer NOT NULL CHECK (actual_photo_count >= 0),
  status export_status NOT NULL DEFAULT 'queued',
  object_key text UNIQUE,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (id, user_id)
);

CREATE TABLE deletion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_ids uuid[] NOT NULL CHECK (cardinality(photo_ids) BETWEEN 1 AND 100),
  scope_snapshot jsonb NOT NULL,
  status deletion_status NOT NULL DEFAULT 'previewed',
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (id, user_id)
);

CREATE TABLE deletion_tombstones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  deletion_job_id uuid REFERENCES deletion_jobs(id),
  deleted_resource_id uuid NOT NULL,
  confirmed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at <= confirmed_at + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, deleted_resource_id)
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES app_user(id),
  actor_user_id uuid REFERENCES app_user(id),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 120),
  target_type text NOT NULL CHECK (char_length(target_type) BETWEEN 1 AND 120),
  target_id uuid,
  correlation_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX photos_user_list_idx ON photos (user_id, status, captured_at DESC NULLS LAST, id DESC);
CREATE INDEX photos_user_analysis_idx ON photos (user_id, analysis_status) WHERE status = 'active';
CREATE INDEX photos_user_review_idx ON photos (user_id, review_status) WHERE status = 'active';
CREATE INDEX upload_batches_user_status_idx ON upload_batches (user_id, status, created_at DESC);
CREATE INDEX upload_items_batch_status_idx ON upload_items (batch_id, status);
CREATE INDEX analysis_versions_photo_status_idx ON analysis_versions (user_id, photo_id, status);
CREATE INDEX photo_tags_user_active_idx ON photo_tags (user_id, tag_id) WHERE is_active;
CREATE INDEX locations_user_active_idx ON locations (user_id, display_name) WHERE is_active;
CREATE INDEX chapters_album_position_idx ON chapters (user_id, album_id, position);
CREATE INDEX chapter_photos_photo_idx ON chapter_photos (user_id, photo_id);
CREATE INDEX export_jobs_user_status_idx ON export_jobs (user_id, status, created_at DESC);
CREATE INDEX deletion_jobs_user_status_idx ON deletion_jobs (user_id, status, created_at DESC);
CREATE INDEX deletion_tombstones_expiry_idx ON deletion_tombstones (expires_at);

CREATE TRIGGER app_user_updated_at BEFORE UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER upload_batches_updated_at BEFORE UPDATE ON upload_batches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER upload_items_updated_at BEFORE UPDATE ON upload_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER photos_updated_at BEFORE UPDATE ON photos FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER tags_updated_at BEFORE UPDATE ON tags FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER photo_tags_updated_at BEFORE UPDATE ON photo_tags FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER locations_updated_at BEFORE UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER albums_updated_at BEFORE UPDATE ON albums FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER chapters_updated_at BEFORE UPDATE ON chapters FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER chapter_recommendations_updated_at BEFORE UPDATE ON chapter_recommendations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER idempotency_records_updated_at BEFORE UPDATE ON idempotency_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER export_jobs_updated_at BEFORE UPDATE ON export_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER deletion_jobs_updated_at BEFORE UPDATE ON deletion_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION prevent_ai_overwrite_of_confirmed_photo_tag() RETURNS trigger AS $$
BEGIN
  IF OLD.review_status = 'confirmed' AND NEW.source = 'ai' THEN
    RAISE EXCEPTION 'AI worker cannot overwrite confirmed photo tags';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER photo_tags_prevent_ai_overwrite
  BEFORE UPDATE ON photo_tags
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ai_overwrite_of_confirmed_photo_tag();
