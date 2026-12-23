-- Switch only the two library view preferences. All values remain valid for older clients.
SET LOCAL lock_timeout = '5s';
ALTER TABLE users ALTER COLUMN library_filter SET DEFAULT 'all',
                  ALTER COLUMN library_sort SET DEFAULT 'composer';
UPDATE users SET library_filter='all', library_sort='composer'
WHERE library_filter <> 'all' OR library_sort <> 'composer';
