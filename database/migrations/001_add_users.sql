-- Adds user accounts and gives teams and skills an owner.
-- For a database created before login existed. A new database gets all of this from schema.sql.
-- Run as the postgres admin user. Then register your account and run 002_claim_existing_data.sql.

BEGIN;

CREATE TABLE users(

   id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
   email         TEXT NOT NULL UNIQUE,
   password_hash TEXT NOT NULL,
   created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON users TO sprintplanner;

-- Empty for now: existing rows have no owner yet. 002 fills it in and makes it required.
ALTER TABLE teams ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE skills ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

-- Names only need to be unique per user: two users can both have a team called "Alpha".
ALTER TABLE teams DROP CONSTRAINT teams_name_key;
ALTER TABLE teams ADD CONSTRAINT teams_owner_id_name_key UNIQUE (owner_id, name);
ALTER TABLE skills DROP CONSTRAINT skills_name_key;
ALTER TABLE skills ADD CONSTRAINT skills_owner_id_name_key UNIQUE (owner_id, name);

COMMIT;