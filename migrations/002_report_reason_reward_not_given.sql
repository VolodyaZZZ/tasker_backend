-- Причина жалобы «Награда не выдана». В существующей БД выполнить один раз (вне транзакции).
ALTER TYPE report_reason_type ADD VALUE IF NOT EXISTS 'reward_not_given' BEFORE 'impossible_requirements';
