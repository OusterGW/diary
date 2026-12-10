# Diary — Дневник класса

Веб-приложение (PWA) для школьного расписания, домашних заданий, фотографий к ДЗ, списка класса, баг-репортов, запросов ДЗ и push-уведомлений на iPhone (iOS 16.4+) и ПК.

Работает как статический сайт (HTML/CSS/JS) поверх **Supabase** (Auth, PostgreSQL, PostgREST, Storage, Realtime, Edge Functions).

---

## Возможности

- **Расписание и ДЗ по дням недели (Пн–Пт):**
  - Автоматический выбор текущего дня недели при входе.
  - Отметки выполнения заданий для каждого ученика (`user_completions`).
  - Просмотр прикреплённых фотографий в лайтбоксе.
  - Автоподбор преподавателя по названию предмета и перетаскивание уроков (для админов).
  - Сохранение и восстановление основного расписания дня, кнопка «Удалить всё ДЗ» для текущего дня.
- **Запросы ДЗ и уведомления:**
  - Ученики могут отправить запрос ДЗ за выбранный день (кнопка «Запросить ДЗ»).
  - Админы получают уведомления в реальном времени (Supabase Realtime + резервный опрос), видят счётчик на колокольчике/иконке PWA, кнопку «Перейти к дню» и отметку «Принято» / «Готово».
  - Нативный **Web Push** (работает на iPhone с экрана «Домой» и на ПК даже при закрытом приложении):
    - админам — о новых запросах ДЗ (кроме аккаунта отправителя);
    - автору запроса — когда другой админ отмечает запрос выполненным;
    - всем пользователям (кроме автора правки) — при добавлении или обновлении ДЗ по предмету.
- **Участники и роли:**
  - `user` (Ученик) — просмотр расписания и ДЗ, отметки выполнения, запросы ДЗ, отправка багов, профиль.
  - `admin` (Админ) — всё то же + редактирование расписания и ДЗ, очистка ДЗ дня, обработка запросов ДЗ.
  - `super_admin` (Главный админ) — всё то же + управление ролями участников и баг-репортами.
- **Оформление:** светлая, тёмная и системная темы в стиле Apple iOS.

---

## Структура проекта

```text
diary/
├── index.html                           # Основной HTML и разметка экранов
├── manifest.json                        # Манифест PWA (standalone)
├── sw.js                                # Service Worker для Web Push и переходов по уведомлениям
├── css/
│   ├── themes.css                       # CSS-переменные светлой и тёмной тем
│   └── styles.css                       # Стили интерфейса
├── js/
│   ├── config.js                        # URL/ключ Supabase, VAPID_PUBLIC_KEY, расписание по умолчанию, иконки
│   ├── api.js                           # Загрузка клиента Supabase, таймауты, сжатие изображений
│   ├── auth.js                          # Вход, регистрация, выход (со сбросом push-подписки)
│   ├── lessons.js                       # Расписание, ДЗ, drag-and-drop, очистка ДЗ дня
│   ├── members.js                       # Список участников и управление ролями
│   ├── profile.js                       # Профиль пользователя, загрузка аватара, права доступа
│   ├── bug.js                           # Отправка и модерация баг-репортов
│   ├── push.js                          # Регистрация sw.js, подписка PushManager, триггеры Edge Function
│   ├── requests.js                      # Запросы ДЗ, Realtime-подписка, опрос, UI уведомлений
│   └── main.js                          # Инициализация приложения, навигация, темы
├── sql/
│   ├── homework_requests.sql            # Таблица homework_requests, RLS и публикация Realtime
│   └── push_subscriptions.sql           # Таблица push_subscriptions, RLS и RPC upsert_push_subscription
└── supabase/
    └── functions/
        └── send-hw-push/
            └── index.ts                 # Edge Function для отправки Web Push (RFC 8291 / 8292)
```

---

## Настройка с нуля

### 1. База данных Supabase

Убедитесь, что в проекте созданы базовые таблицы приложения (`profiles`, `lessons`, `base_lessons`, `user_completions`, `bug_reports`) и Storage-бакеты (`avatars`, `diary-photos`, `bug-media`).

Затем выполните в **Supabase SQL Editor** два скрипта целиком:
1. `sql/homework_requests.sql` — таблица запросов ДЗ, политики RLS и включение `supabase_realtime`.
2. `sql/push_subscriptions.sql` — таблица push-подписок и функция `upsert_push_subscription`.

### 2. VAPID-ключи для Web Push

Сгенерируйте пару ключей P-256 (например, через Node.js):

```bash
node -e "const c=require('crypto'); const {publicKey,privateKey}=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'}); const jwk=privateKey.export({format:'jwk'}); const rawPub=Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]); console.log('VAPID_PUBLIC_KEY=' + rawPub.toString('base64url')); console.log('VAPID_PRIVATE_KEY=' + jwk.d);"
```

- Публичный ключ `VAPID_PUBLIC_KEY` укажите в `js/config.js` (переменная `VAPID_PUBLIC_KEY`).
- Приватный ключ `VAPID_PRIVATE_KEY` **никогда не добавляйте в клиентский код** — он задаётся только в секретах Supabase.

### 3. Деплой Edge Function `send-hw-push`

Добавьте секреты в **Supabase → Edge Functions → Secrets** (или через CLI):
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT` (например, `mailto:admin@example.com`)

Задеплойте `supabase/functions/send-hw-push/index.ts` с именем **`send-hw-push`** и отключённой проверкой шлюза JWT (`--no-verify-jwt` / выключить **Enforce JWT Verification** в панели Supabase, так как функция сама проверяет токен через `auth.getUser()`):

```bash
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:admin@example.com
npx supabase functions deploy send-hw-push --no-verify-jwt
```

> Важно: отдельный Database Webhook на `homework_requests` создавать не нужно — клиент сам вызывает `send-hw-push`.

### 4. Хостинг и запуск на iPhone

- Разместите файлы (включая `sw.js` в корне сайта) на любом статическом хостинге с **HTTPS** (например, GitHub Pages, Netlify, Vercel).
- На iPhone (iOS 16.4+) откройте сайт в **Safari**, нажмите **Поделиться → На экран «Домой»**, откройте **Diary** с добавленной иконки, войдите в аккаунт и разрешите уведомления.
