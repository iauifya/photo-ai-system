CREATE TABLE ai_tag_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  photo_id uuid NOT NULL,
  analysis_version_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('scene','subject','tone','mood','composition','style')),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 60),
  confidence numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  review_status review_status NOT NULL DEFAULT 'candidate',
  is_active boolean NOT NULL DEFAULT true,
  actor_user_id uuid REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (photo_id,user_id) REFERENCES photos(id,user_id),
  FOREIGN KEY (analysis_version_id,user_id) REFERENCES analysis_versions(id,user_id)
);
CREATE UNIQUE INDEX ai_tag_suggestions_once ON ai_tag_suggestions (analysis_version_id,category,lower(text));
CREATE INDEX ai_tag_suggestions_active ON ai_tag_suggestions (photo_id,user_id) WHERE is_active;
CREATE TRIGGER ai_tag_suggestions_updated_at BEFORE UPDATE ON ai_tag_suggestions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
