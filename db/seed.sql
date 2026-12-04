-- Демо-данные для локальной разработки. НЕ применять на боевом сервере.
-- Пароль всех демо-аккаунтов: Tasker123
--   admin@tasker.kz     администратор
--   user@tasker.kz      участник (есть отзывы и жалобы)
--   user2@tasker.kz     участник
--   coffee@tasker.kz    компания, одобрена
--   fitness@tasker.kz   компания, одобрена
--   boutique@tasker.kz  компания, ждёт проверки
BEGIN;

INSERT INTO users (email, full_name, role, password_hash)
SELECT v.email, v.name, v.role::user_role, crypt('Tasker123', gen_salt('bf', 12))
FROM (VALUES
  ('admin@tasker.kz', 'Администратор', 'admin'),
  ('user@tasker.kz',  'Алия Нурлановна Сеитова', 'user'),
  ('user2@tasker.kz', 'Данияр Ахметов', 'user')
) AS v(email, name, role);

INSERT INTO companies (email, name, bin, contact_phone, status, password_hash)
SELECT v.email, v.name, v.bin, v.phone, v.status::company_status, crypt('Tasker123', gen_salt('bf', 12))
FROM (VALUES
  ('coffee@tasker.kz',   'Кофейня «Melly’s»',   '123456789013', '+77010000001', 'approved'),
  ('fitness@tasker.kz',  'Фитнес-клуб «Ритм»',  '000000000001', '+77010000002', 'approved'),
  ('boutique@tasker.kz', 'Бутик «Линия»',       '000000000002', '+77010000003', 'pending')
) AS v(email, name, bin, phone, status);

INSERT INTO promotions (company_id, title, description, conditions, address, reward, source_url, status, starts_at, ends_at)
SELECT c.id, v.title, v.description, v.conditions, v.address, v.reward, 'https://example.com/', v.status::promotion_status,
       now() + make_interval(days => v.from_days), now() + make_interval(days => v.to_days)
FROM (VALUES
  ('coffee@tasker.kz', 'Проверьте часы работы кофейни',
   'Посетите кофейню за 15 минут до закрытия и проверьте, совпадают ли указанные часы с фактическими.',
   E'Придите по адресу за 15 минут до закрытия.\nСделайте чёткое фото витрины и графика работы.\nОставьте оценку и отзыв с фото.',
   'Астана, ул. Рыскулбекова, 16', 'Латте в подарок', 'approved', -10, 60),
  ('coffee@tasker.kz', 'Фото чашки в историях',
   'Опубликуйте фото напитка в историях и отметьте кофейню.',
   E'Закажите любой напиток.\nОпубликуйте историю с отметкой кофейни.\nПриложите скриншот к отзыву.',
   'онлайн', 'Капучино 250 мл в подарок', 'approved', -5, 45),
  ('fitness@tasker.kz', '7 дней тренировок',
   'Посетите семь тренировок и расскажите о результате.',
   E'Запишитесь на пробную неделю.\nОтметьтесь на семи занятиях.\nОставьте отзыв с фото из зала.',
   'Астана, пр. Мангилик Ел, 10', 'Месяц абонемента со скидкой 50%', 'approved', -3, 30),
  ('fitness@tasker.kz', 'Онлайн-разминка',
   'Повторите утреннюю разминку по видео клуба.',
   E'Посмотрите видео.\nСделайте фото во время разминки.',
   'онлайн', 'Бутылка для воды', 'approved', -1, 20),
  ('coffee@tasker.kz', 'Отзыв о новом меню',
   'Попробуйте блюдо из нового меню и поделитесь впечатлениями.',
   'Приложите фото блюда.', 'Астана, ул. Рыскулбекова, 16', 'Десерт в подарок', 'finished', -40, -2),
  ('fitness@tasker.kz', 'Приведи друга',
   'Приходите на тренировку вдвоём.', 'Сделайте общее фото.',
   'Астана, пр. Мангилик Ел, 10', 'Протеиновый коктейль', 'pending', 1, 30)
) AS v(email, title, description, conditions, address, reward, status, from_days, to_days)
JOIN companies c ON c.email = v.email;

INSERT INTO participations (user_id, promotion_id, joined_at)
SELECT u.id, p.id, now() - make_interval(days => v.days)
FROM (VALUES
  ('user@tasker.kz',  'Проверьте часы работы кофейни', 6),
  ('user@tasker.kz',  'Отзыв о новом меню', 20),
  ('user@tasker.kz',  'Фото чашки в историях', 2),
  ('user2@tasker.kz', '7 дней тренировок', 1)
) AS v(email, title, days)
JOIN users u ON u.email = v.email
JOIN promotions p ON p.title = v.title;

INSERT INTO reviews (participation_id, rating, comment, photo_path)
SELECT pt.id, v.rating, v.comment, v.photo
FROM (VALUES
  ('user@tasker.kz',  'Проверьте часы работы кофейни', 5, 'Пришла за 15 минут до закрытия, график совпал, награду выдали.', '/uploads/demo-1.webp'),
  ('user@tasker.kz',  'Отзыв о новом меню', 4, 'Новое меню понравилось, десерт принесли быстро.', '/uploads/demo-2.webp'),
  ('user2@tasker.kz', '7 дней тренировок', 3, 'Тренировки хорошие, но в зале тесно.', '/uploads/demo-3.webp')
) AS v(email, title, rating, comment, photo)
JOIN users u ON u.email = v.email
JOIN promotions p ON p.title = v.title
JOIN participations pt ON pt.user_id = u.id AND pt.promotion_id = p.id;

INSERT INTO reports (promotion_id, reporter_id, reason_type, description, status, admin_comment, resolved_by)
SELECT p.id, u.id, v.reason::report_reason_type, v.description, v.status::report_status, v.comment,
       CASE WHEN v.status <> 'open' THEN (SELECT id FROM users WHERE email = 'admin@tasker.kz') END
FROM (VALUES
  ('user@tasker.kz',  'Фото чашки в историях', 'reward_not_given', 'Выполнила все условия, но напиток в подарок не выдали.', 'open', NULL),
  ('user@tasker.kz',  '7 дней тренировок', 'impossible_requirements', 'Требуют условия, которых не было в задании.', 'approved', 'Проверили условия и подтвердили нарушение.'),
  ('user@tasker.kz',  'Отзыв о новом меню', 'wrong_reward_info', 'Награда отличалась от указанной в задании.', 'rejected', 'Компания подтвердила, что награда совпадает с описанием.'),
  ('user2@tasker.kz', '7 дней тренировок', 'other', 'Администратор зала отказался отмечать посещение.', 'open', NULL)
) AS v(email, title, reason, description, status, comment)
JOIN users u ON u.email = v.email
JOIN promotions p ON p.title = v.title;

COMMIT;
