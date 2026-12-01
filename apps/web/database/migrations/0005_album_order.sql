ALTER TABLE albums ADD COLUMN position integer;
WITH ordered AS (
  SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) - 1 AS position FROM albums
)
UPDATE albums SET position=ordered.position FROM ordered WHERE albums.id=ordered.id;
ALTER TABLE albums ALTER COLUMN position SET NOT NULL,
  ADD CHECK (position >= 0),
  ADD CONSTRAINT albums_user_position_unique UNIQUE (user_id, position) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE chapters DROP CONSTRAINT chapters_album_id_position_key,
  ADD CONSTRAINT chapters_album_position_unique UNIQUE (album_id, position) DEFERRABLE INITIALLY DEFERRED;
