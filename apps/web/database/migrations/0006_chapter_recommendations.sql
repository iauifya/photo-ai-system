ALTER TABLE ai_analysis_jobs
  ADD COLUMN recommendation_album_id uuid,
  ADD COLUMN chapter_revision text,
  ADD CONSTRAINT recommendation_scope CHECK ((recommendation_album_id IS NULL) = (chapter_revision IS NULL));
CREATE INDEX recommendation_jobs_scope ON ai_analysis_jobs(user_id,photo_id,recommendation_album_id,created_at DESC)
  WHERE recommendation_album_id IS NOT NULL;
ALTER TABLE chapter_recommendations ADD COLUMN rank smallint CHECK (rank BETWEEN 1 AND 3);
CREATE UNIQUE INDEX recommendation_rank ON chapter_recommendations(analysis_version_id,rank) WHERE rank IS NOT NULL;
