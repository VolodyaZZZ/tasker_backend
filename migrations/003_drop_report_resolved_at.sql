-- Убираем дату решения по жалобе. Комментарий администратора остаётся обязательным.
BEGIN;

-- CASCADE удаляет и старое проверочное ограничение, в котором участвовала эта колонка
ALTER TABLE reports DROP COLUMN resolved_at CASCADE;

ALTER TABLE reports ADD CONSTRAINT reports_decision_comment_check
  CHECK (status = 'open'
         OR (admin_comment IS NOT NULL AND char_length(btrim(admin_comment)) > 0));

COMMIT;
