-- Gives every team and skill that has no owner to the first account (the lowest user id),
-- then makes an owner required. Run as the postgres admin user, after registering.
-- If there is no account yet, this fails and changes nothing: register first.

BEGIN;

UPDATE teams SET owner_id = (SELECT min(id) FROM users) WHERE owner_id IS NULL;
UPDATE skills SET owner_id = (SELECT min(id) FROM users) WHERE owner_id IS NULL;

ALTER TABLE teams ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE skills ALTER COLUMN owner_id SET NOT NULL;

COMMIT;