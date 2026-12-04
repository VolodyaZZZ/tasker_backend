# Tasker Backend

REST API каталога акций и челленджей на Node.js 22+, Express и PostgreSQL.

## Быстрый запуск на Windows

Дважды щёлкните `setup-db.bat`. Скрипт после подтверждения удаляет базу `tasker`, создаёт её заново из `ebobo_2.sql`, добавляет демо-данные из `db/seed.sql`, копирует демо-фото в `uploads` и настраивает `.env` на подключение пользователя `postgres` (прежний файл сохраняется в `.env.bak`). Нужна установленная PostgreSQL 13+ (компоненты Server и Command Line Tools). Если вход без пароля не настроен, скрипт спросит пароль и запишет его в `.env`. Демо-аккаунты перечислены в начале `db/seed.sql`. Затем выполните `npm.cmd start`.

## Запуск вручную

1. Создайте пустую БД `tasker` и выполните `psql -v ON_ERROR_STOP=1 -d tasker -f ebobo_2.sql`. Для БД, уже созданной из исходной схемы v2, выполните только `psql -v ON_ERROR_STOP=1 -d tasker -f migrations/001_company_accounts_and_rating.sql`. Миграция пересчитывает рейтинг из сохранённых отзывов. Существующим компаниям без учётных данных администратор БД может назначить email и bcrypt-хеш пароля одним обновлением.
   Уже существующую БД обновляют миграциями по порядку, выполняя только ещё не применённые (`psql -v ON_ERROR_STOP=1 -d tasker -f migrations/<файл>`):
   - `002_report_reason_reward_not_given.sql` — причина жалобы «Награда не выдана»;
   - `003_drop_report_resolved_at.sql` — убирает дату решения по жалобе;
   - `004_promotion_address_reward_dates.sql` — адрес по умолчанию «онлайн», поле награды `reward`, обязательные даты (акции без дат нужно заполнить заранее);
   - `005_avatars.sql` — пути к аватару участника и логотипу компании;
   - `006_no_user_blocking_no_company_rejected.sql` — убирает блокировку участников и статус компании `rejected`;
   - `007_optional_source_url.sql` — ссылка на источник в объявлении необязательна.
2. Скопируйте `.env.example` в `.env`. Укажите свой `DATABASE_URL`, случайный `JWT_SECRET` и адрес фронтенда в `CORS_ORIGIN`. Секрет можно сгенерировать командой `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
3. Установите зависимости через `npm install` и запустите `npm start`. На Windows при ограничении PowerShell используйте `npm.cmd`.
4. Для создания администратора задайте `ADMIN_EMAIL`, `ADMIN_NAME` и `ADMIN_PASSWORD` в окружении и выполните `npm run admin:create`.
5. Проверьте `GET http://localhost:3000/api/health`. Отдельные проверки запускаются через `npm test`.

Фотографии хранятся на диске в каталоге `uploads` (переопределяется через `UPLOADS_DIR`). При размещении сервера используйте постоянное хранилище для этого каталога. Поле `photo_path` содержит путь относительно адреса API.

## API

Все маршруты ниже имеют префикс `/api`. Закрытые маршруты принимают заголовок `Authorization: Bearer <token>`. Токен действует 2 часа. Формат ошибки — `{"error":"сообщение"}`. Списки поддерживают `limit` и `offset` (по умолчанию 20 и 0).

| Метод и путь | Входные данные или назначение |
|---|---|
| `POST /auth/register/user` | `email`, `password`, `full_name`, опционально `phone` |
| `POST /auth/register/company` | `email`, `password`, `name`, `bin`, опционально `contact_phone` |
| `POST /auth/login` | `email`, `password` (роль определяется по аккаунту). Как и регистрация, возвращает `{token, account}` |
| `GET /me` | Текущий аккаунт |
| `GET /promotions` | Каталог действующих акций. Фильтры `q` по названию и `company_id` |
| `GET /promotions/:id`, `GET /companies/:id` | Страница акции или компании |
| `GET /promotions/:id/reviews`, `GET /companies/:id/reviews` | Публичные отзывы |
| `GET /user/dashboard` | Профиль, история участий и отзывы, жалобы с причинами решения |
| `PUT /user/avatar`, `PUT /company/logo` | `multipart/form-data` с `photo` (JPG, PNG, WebP до 5 МиБ). Картинка обрезается до квадрата 512 px и сохраняется в `uploads`, в БД пишется путь; прежний файл удаляется |
| `POST /user/promotions/:id/reviews` | `multipart/form-data` с `rating`, `comment`, `photo` (JPG, PNG, WebP до 5 МиБ) |
| `POST /user/promotions/:id/reports`, `PUT /user/promotions/:id/reports` | `reason_type` из схемы БД и `description` от 10 символов. `PUT` изменяет свою ещё не рассмотренную жалобу |
| `GET /company/reports` | Одобренные жалобы на акции своей компании: причина, описание, ответ администрации, акция |
| `GET /company/dashboard` | Рейтинг, число отзывов и подтверждённых жалоб, объявления, последние отзывы |
| `POST /company/promotions`, `PUT /company/promotions/:id` | `title`, `description`, `starts_at`, `ends_at` (обязательны, ISO 8601 с часовым поясом), опционально `source_url` (HTTP/HTTPS), `conditions`, `address` (пустой сохраняется как «онлайн»), `reward` (до 200 символов). Изменение возвращает объявление в черновик |
| `GET /company/promotions/:id`, `DELETE /company/promotions/:id` | Чтение своего объявления и скрытие из каталога с сохранением истории |
| `POST /company/promotions/:id/submit`, `POST /company/promotions/:id/finish` | Отправка на модерацию и завершение одобренного объявления |
| `GET /admin/dashboard` | Счётчики модерации |
| `GET /admin/companies`, `GET /admin/promotions`, `GET /admin/reports` | Очереди модерации с фильтром `status`. По умолчанию `pending` для компаний и объявлений, `open` для жалоб |
| `GET /admin/reports/:id` | Одна жалоба с названием компании, автором, числом подтверждённых жалоб и фото из отзыва автора на это задание (`photo_path`, может быть `null`) |
| `PATCH /admin/companies/:id/status` | `status` = `approved` или `blocked`. БИН администратор сверяет вручную |
| `PATCH /admin/promotions/:id/status` | `status` = `approved`, `rejected` или `hidden` |
| `PATCH /admin/reports/:id/resolve` | `status` = `approved` или `rejected` и обязательный `admin_comment` |
| `GET /admin/users` | Список участников |

Компания создаёт черновик. После одобрения компании черновик можно отправить на модерацию. Действующие одобренные объявления появляются в каталоге. Участие и отзыв фиксируются одной транзакцией. Один пользователь может оставить один отзыв и одну жалобу на объявление, причём для жалобы достаточно доступного объявления.

В PostgreSQL `reviews.rating` принимает целые оценки от 1 до 5. Представление `v_company_stats` вычисляет среднее по всем отзывам на объявления компании, включая скрытые и завершённые, с округлением до двух знаков. Для компании без отзывов `rating` равен `null`. Три подтверждённые жалобы автоматически блокируют компанию. Заблокированная компания может войти и видеть кабинет, но изменения запрещены (403), а её акции видны только участникам, которые уже участвовали в них или жаловались (публичные маршруты учитывают токен участника, в ответе `company_blocked: true`).

## Интеграционная проверка

Создайте отдельную пустую тестовую БД, примените к ней `ebobo_2.sql`, укажите её URL в переменной `TASKER_TEST_DATABASE_URL` и запустите `npm test`. Тест создаёт демонстрационные записи, поэтому для повторного прогона используйте новую тестовую БД.
