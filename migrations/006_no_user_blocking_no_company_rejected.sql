-- Убирает блокировку участников и статус компании 'rejected'.
-- Компании со статусом 'rejected', если такие есть, становятся 'blocked'.
BEGIN;
ALTER TABLE users DROP COLUMN IF EXISTS is_blocked;

-- Значение из enum удалить нельзя, поэтому тип пересоздаётся.
CREATE TYPE company_status_new AS ENUM ('pending', 'approved', 'blocked');
ALTER TABLE companies ALTER COLUMN status DROP DEFAULT;
ALTER TABLE companies ALTER COLUMN status TYPE company_status_new
  USING (CASE status::text WHEN 'rejected' THEN 'blocked' ELSE status::text END)::company_status_new;
DROP TYPE company_status;
ALTER TYPE company_status_new RENAME TO company_status;
ALTER TABLE companies ALTER COLUMN status SET DEFAULT 'pending';
COMMIT;
