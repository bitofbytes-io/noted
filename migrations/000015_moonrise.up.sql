-- NULL uses the automatic edition, including every pre-existing piece.
SET LOCAL lock_timeout = '5s';
ALTER TABLE pieces ADD COLUMN appearance jsonb;
