-- Keep choices made since upgrading.
SET LOCAL lock_timeout = '5s';
ALTER TABLE users ALTER COLUMN library_filter SET DEFAULT 'current',
                  ALTER COLUMN library_sort SET DEFAULT 'title';
