-- Аватар участника и логотип компании: файл лежит в uploads, в БД только путь.
BEGIN;
ALTER TABLE users     ADD COLUMN IF NOT EXISTS avatar_path TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS logo_path   TEXT;
COMMIT;
