# Diary — Дневник класса

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Backend-3ECF8E?logo=supabase&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Web%20Push-007AFF)
![GitHub Pages](https://img.shields.io/badge/Deploy-GitHub%20Pages-222222?logo=github)

Современное веб-приложение (**PWA**) для школьного расписания, домашних заданий, объявлений, вложений, запросов ДЗ, баг-репортов и нативных **Web Push**-уведомлений на iPhone (iOS 16.4+), Android и ПК.

Интерфейс выполнен в стиле **iOS 27 Minimalism** (светлая, тёмная OLED и автоматическая системная темы, стеклянный плавающий таббар, нативные свайпы и bottom sheet модалки).

**Демо:** [https://oustergw.github.io/diary/](https://oustergw.github.io/diary/)

---

## Возможности

### Расписание и домашнее задание (Пн–Пт)
- **Умный выбор дня и дат:** автоматически переключается на следующий учебный день через 10 минут после окончания последнего урока; в пятницу после уроков Пн–Чт уже показывают даты следующей недели, а в 18:00 вся неделя сдвигается вперёд.
- **Таймер уроков и перемен:** отображает оставшееся время до конца урока, перемены и до начала следующего урока.
- **Плавные свайпы между днями:** перелистывание пальцем с предпросмотром соседнего дня и быстрой реакцией.
- **Отметки выполнения:** личные чекбоксы для каждого ученика (`user_completions`) с автоматическим сбросом в начале новой учебной недели.
- **Медиа и файлы:**
  - загрузка фото с клиентским сжатием и обрезкой (`ImageCropModal`);
  - полноэкранный просмотрщик (`Lightbox`) со свайпами, закрытием свайпом вниз, зумом и панорамированием;
  - прикрепление документов (PDF, DOCX, PPTX и др., до 25 МБ) и безопасная проверка ссылок;
  - быстрый шаринг ДЗ с фотографиями в Telegram.
- **Объявления и статусы уроков:** закреплённые объявления сверху дня (включая бесшумную публикацию), отметка «Урока не будет» и пометка контрольной работы.
- **Кэш и скорость:** Service Worker (`sw.js`) с раздельным кэшированием shell, Vite-ассетов и Storage-медиа + локальный bootstrap-кэш для мгновенного запуска.

### Редактирование (Админ и Главный админ)
- Inline-режим правки прямо на экране расписания.
- **Drag-and-Drop** перестановка уроков в пределах дня.
- Добавление, редактирование и удаление уроков (включая «Окно»), очистка всего ДЗ за день с подтверждением и автоматической очисткой файлов в Storage.
- Сохранение текущего дня как базового расписания и восстановление из `base_lessons` с подтверждением и защитой от потери данных.
- Переключатель **«Бесшумно»**, чтобы не отправлять push-уведомления при мелких правках.

### Запросы ДЗ и Web Push-уведомления
- Ученики отправляют запрос ДЗ на выбранный день с комментарием.
- Статусы запросов: *Ожидает* / *В работе* / *Выполнено* (с группировкой, отменой и удалением).
- Нативный **Web Push** (RFC 8291 / 8292 через Supabase Edge Function `send-hw-push`):
  - добавление/обновление ДЗ (`lesson_hw`);
  - новое/обновлённое объявление (`announcement`);
  - отмена или восстановление урока (`lesson_cancelled`);
  - запросы ДЗ: новый запрос → админам, взятие в работу / выполнение → автору;
  - баг-репорты: новое обращение → главному админу, смена статуса → автору;
  - выдача или снятие прав администратора (`role_changed`).
- Счётчик ожидающих запросов на таббаре и иконке PWA (`setAppBadge`).

### Участники и роли
- **`user` (Ученик):** просмотр расписания и ДЗ, отметки выполнения, запросы ДЗ, профиль и отправка багов/отзывов.
- **`admin` (Админ):** всё то же + редактирование расписания, ДЗ и объявлений, очистка ДЗ дня, отдельная вкладка «Запросы».
- **`super_admin` (Главный админ):** всё то же + управление ролями участников, редактирование профилей и аватаров других пользователей, полная админ-панель.
- Сетка участников в виде карточек с мягким градиентным свечением в цвет аватарки и контекстным меню (`...`).
- Режим **«Смотреть как ученик»** в настройках для админов.

### Настройки и админ-панель
- **Настройки:** редактирование имени, загрузка/обрезка/смена цвета аватарки, выбор темы (*Светлая / Тёмная / Авто*), управление Web Push и тестовое уведомление, отправка баг-репортов и просмотр своих обращений с комментариями и отменой, приветственный экран (onboarding).
- **Админ-панель** (`super_admin`):
  - **Статистика:** заходы и журнал действий за период (*Сегодня / Неделя / Всё время*), точные счётчики, фильтр по участнику, переключатель «Не показывать себя», полная очистка статистики.
  - **Звонки:** редактор времени начала, длительности и перемен для всех уроков.
  - **Запросы ДЗ:** обработка входящих запросов.
  - **Баги и отзывы:** просмотр обращений и медиа, комментарии, смена статуса (*Новое / В работе / Исправлено / Отменён*), удаление с очисткой файлов из Storage.

---

## Технологический стек

| Слой | Технологии |
| :--- | :--- |
| Frontend | React 19, Vite 6, Lucide React |
| Стили | Чистый CSS с design tokens (`tokens.css`), OLED Dark & Light темы, `100dvh` / `safe-area` |
| Backend | Supabase (Auth с email OTP-кодом, PostgreSQL, PostgREST, Storage, Edge Functions) |
| PWA / Push | `manifest.json`, Service Worker (`sw.js`), Web Push (VAPID, RFC 8291/8292) |
| Хостинг | GitHub Pages (сборка Vite из `app/` в корень репозитория) |

---

## Структура проекта

```text
diary/
├── index.html                           # Скомпилированный вход для GitHub Pages
├── 404.html                             # Fallback для GitHub Pages
├── manifest.json                        # Манифест PWA (standalone)
├── icon.png                             # Иконка приложения (512×512)
├── sw.js                                # Service Worker (кэш + Web Push + навигация)
├── vite.config.js                       # Конфиг Vite (root: app/, outDir: ./)
├── package.json                         # Зависимости и скрипты сборки
├── scripts/
│   └── clean-assets.mjs                 # Очистка устаревших бандлов в assets/ перед сборкой
├── assets/                              # Собранные JS/CSS чанки для GitHub Pages
├── app/
│   ├── index.html                       # Шаблон HTML для Vite
│   └── src/
│       ├── main.jsx                     # Точка входа React
│       ├── App.jsx                      # Сессия, роутинг вкладок, push-навигация, плавающий таббар
│       ├── lib/
│       │   └── supabase.js              # Клиент Supabase, звонки, даты, сжатие фото, Storage-утилиты
│       ├── services/
│       │   ├── analytics.js             # Учёт посещений и журнал действий
│       │   └── push.js                  # SW, подписка PushManager, триггеры Edge Function
│       ├── pages/
│       │   ├── AuthPage.jsx             # Вход, регистрация по 8-значному email-коду, сброс пароля
│       │   ├── SchedulePage.jsx         # Расписание, ДЗ, свайпы, drag-and-drop, объявления, шаринг
│       │   ├── MembersPage.jsx          # Участники класса, роли, редактирование профилей
│       │   ├── RequestsPage.jsx         # Вкладка «Запросы» для админов
│       │   ├── AdminPage.jsx            # Статистика, звонки, запросы, модерация багов
│       │   └── SettingsPage.jsx         # Профиль, тема, push, баг-репорты, «О приложении»
│       ├── components/
│       │   ├── Avatar.jsx               # Аватар или инициалы с фоновым цветом
│       │   ├── BottomSheet.jsx          # Модальная шторка со свайпом вниз
│       │   ├── HwRequestsList.jsx       # Список и управление запросами ДЗ
│       │   ├── ImageCropModal.jsx       # Обрезка фото (аватары и ДЗ)
│       │   ├── IosSwitch.jsx            # Тумблер в стиле iOS
│       │   ├── Lightbox.jsx             # Полноэкранный просмотр фото (зум, свайпы)
│       │   ├── OnboardingOverlay.jsx    # Приветственный экран и настройка push
│       │   └── Toast.jsx                # Всплывающие уведомления
│       └── styles/
│           ├── tokens.css               # Цвета, тени, радиусы, кривые анимаций, breakpoints
│           └── global.css               # Стили всех экранов, карточек, дока и модалок
├── sql/                                 # SQL-миграции и RLS-политики Supabase
└── supabase/
    └── functions/
        └── send-hw-push/
            └── index.ts                 # Edge Function для отправки Web Push
```

---

## Локальная разработка и сборка

Требуется **Node.js 18+**.

```bash
# Установка зависимостей
npm install

# Запуск dev-сервера (Vite)
npm run dev

# Продакшн-сборка в корень (обновляет index.html и assets/ для GitHub Pages)
npm run build

# Локальный предпросмотр собранного приложения
npm run preview
```

> Перед деплоем на GitHub Pages всегда запускайте `npm run build` и коммитьте обновлённые `index.html` и `assets/`. Скрипт `scripts/clean-assets.mjs` автоматически удаляет старые хэшированные файлы.

---

## Настройка Supabase с нуля

### 1. Базовые таблицы и Storage

Убедитесь, что в проекте Supabase созданы:
- **Таблицы:** `profiles`, `lessons`, `base_lessons`, `user_completions`, `bug_reports`.
- **Storage-бакеты:** `avatars`, `diary-photos`, `lesson-files`, `bug-media`.

Затем выполните нужные скрипты из папки `sql/` в **Supabase SQL Editor**:

| Файл | Назначение |
| :--- | :--- |
| `sql/homework_requests.sql` | Таблица `homework_requests`, RLS и публикация Realtime |
| `sql/push_subscriptions.sql` | Таблица `push_subscriptions`, RLS и RPC `upsert_push_subscription` |
| `sql/announcements.sql` | Объявления сверху дня (`announcements`) |
| `sql/bell_schedule.sql` | Единые настройки и расписание звонков (`app_settings`) |
| `sql/app_visits.sql` | Учёт заходов (`app_visits`) и журнал действий |
| `sql/bug_comments.sql` | Комментарии к баг-репортам и отзывам (`bug_comments`) |
| `sql/bug_reports_cancel.sql` | Разрешение автору отменять свой отчёт (`status = 'cancelled'`) |
| `sql/unconfirmed_users_status.sql` | RPC `get_unconfirmed_user_ids` для админов |
| `sql/profile_avatar_color.sql` | *Опционально:* колонка `avatar_color` в `profiles` |
| `sql/check_email_registered.sql` | *Legacy:* не используется текущим UI сброса пароля |
| `sql/user_grades.sql` | *Опционально / legacy:* таблица `user_grades` |

### 2. Клиентская конфигурация

В [`app/src/lib/supabase.js`](app/src/lib/supabase.js) укажите параметры вашего проекта:
- `SUPABASE_URL` — URL проекта Supabase;
- `SUPABASE_KEY` — публичный ключ (`sb_publishable_...` или `anon`);
- `VAPID_PUBLIC_KEY` — публичный VAPID-ключ для Web Push.

> Приватный ключ `VAPID_PRIVATE_KEY` и `service_role` **никогда не добавляйте в клиентский код**.

### 3. VAPID-ключи и Edge Function `send-hw-push`

Сгенерируйте пару ключей P-256 через Node.js:

```bash
node -e "const c=require('crypto'); const {privateKey}=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'}); const jwk=privateKey.export({format:'jwk'}); const rawPub=Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]); console.log('VAPID_PUBLIC_KEY=' + rawPub.toString('base64url')); console.log('VAPID_PRIVATE_KEY=' + jwk.d);"
```

Задайте секреты и задеплойте функцию (с `--no-verify-jwt`, так как проверка токена выполняется внутри функции через `auth.getUser()` и проверку роли в `profiles`):

```bash
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:admin@example.com
npx supabase functions deploy send-hw-push --no-verify-jwt
```

---

## Установка как приложение (PWA)

- **iPhone / iPad (iOS 16.4+):** откройте сайт в **Safari** → нажмите **Поделиться** → **На экран «Домой»**. После запуска с иконки войдите в аккаунт и разрешите push-уведомления.
- **Android (Chrome):** откройте меню браузера → **Добавить на главный экран** / **Установить приложение**.
- **ПК (Chrome / Edge):** нажмите иконку установки в адресной строке.

Для работы Service Worker и Web Push сайт должен обслуживаться по **HTTPS**, а `sw.js` должен находиться в корне приложения.
