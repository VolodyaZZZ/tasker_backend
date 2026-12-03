-- Адрес по умолчанию «онлайн», поле награды, обязательные даты начала и окончания.
-- Если в БД есть акции без дат, миграция остановится и ничего не изменит: сначала заполните их, например
--   UPDATE promotions SET starts_at = '2026-12-01T00:00:00+05:00', ends_at = '2026-12-31T23:59:59+05:00' WHERE id = ...;
BEGIN;

ALTER TABLE promotions ADD COLUMN reward VARCHAR(200);

UPDATE promotions SET address = 'онлайн' WHERE address IS NULL OR btrim(address) = '';
ALTER TABLE promotions
  ALTER COLUMN address SET DEFAULT 'онлайн',
  ALTER COLUMN address SET NOT NULL,
  ALTER COLUMN starts_at SET NOT NULL,
  ALTER COLUMN ends_at SET NOT NULL;

COMMIT;
