-- Ссылка на источник в объявлении становится необязательной.
ALTER TABLE promotions ALTER COLUMN source_url DROP NOT NULL;
