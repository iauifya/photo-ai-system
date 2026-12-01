CREATE OR REPLACE FUNCTION prevent_ai_overwrite_of_confirmed_photo_tag() RETURNS trigger AS $$
BEGIN
  IF OLD.review_status = 'confirmed' AND OLD.source = 'ai' THEN
    IF OLD.is_active AND NOT NEW.is_active AND NEW.review_status = 'rejected'
       AND NEW.source = OLD.source AND NEW.actor_user_id = OLD.user_id
       AND current_setting('app.rejected_photo_tag', true) = OLD.id::text THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'AI worker cannot overwrite confirmed photo tags';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
