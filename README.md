# tgifer — Telegram GIF ↔ скачиваемый .gif

- **Анимация**, **видео MP4** или **документ `.mp4`** → бот кодирует ролик и присылает **документ `.gif`** для скачивания (не встроенное видео в ленте).

## Требования

Локально без Docker: Node.js 18+, **`ffmpeg`** / **`ffprobe`** (macOS: `brew install ffmpeg`).

С Docker: только Docker (в образе уже есть Node и FFmpeg).

## Запуск локально (Node)

```bash
cp .env.example .env
# Впиши BOT_TOKEN от @BotFather
npm install
npm start
```

## Запуск в Docker

```bash
cp .env.example .env
# Впиши BOT_TOKEN

docker compose up -d --build
```

Или без Compose:

```bash
docker build -t tgifer .
docker run --rm -e BOT_TOKEN="..." tgifer
```

Переменные:

- **`BOT_TOKEN`** — обязательна
- **`MAX_GIF_DURATION_SEC`** — лимит длительности при MP4→GIF (по умолчанию 120)

## CI/CD (GitHub Actions)

После пуша репозитория на GitHub:

| Workflow | Когда | Что делает |
|----------|--------|------------|
| **CI** | PR и push в `main` / `master` | `npm ci`, проверка синтаксиса, сборка образа без публикации |
| **Docker publish** | Push в `main` / `master` и теги `v*` | Сборка и пуш в **GitHub Container Registry**: `ghcr.io/<владелец>/<репозиторий>` — теги `latest` (с ветки по умолчанию), semver с релизных тегов, плюс короткий SHA |

На проде:

```bash
docker pull ghcr.io/OWNER/REPO:latest
docker run -d --restart unless-stopped -e BOT_TOKEN="..." ghcr.io/OWNER/REPO:latest
```

Подставь свой путь к образу (все буквы в имени образа для GHCR должны быть в нижнем регистре — в workflow это учтено).

## Ограничения Telegram

- Лимит на отправку **документа** у ботов выше, чем у анимации, но очень большие GIF всё равно могут упереться в лимиты Telegram.
- Итоговый `.gif` может быть крупнее исходного MP4; очень длинные клипы лучше резать до конвертации.
