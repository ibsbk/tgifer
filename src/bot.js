import "dotenv/config";
import { Telegraf, Input } from "telegraf";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { randomBytes } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const BOT_TOKEN = process.env.BOT_TOKEN;
const MAX_GIF_DURATION_SEC = Number(process.env.MAX_GIF_DURATION_SEC ?? 120);

if (!BOT_TOKEN) {
  console.error("Задайте BOT_TOKEN в .env (см. .env.example)");
  process.exit(1);
}

function tempPath(prefix, ext) {
  return join(tmpdir(), `${prefix}-${randomBytes(8).toString("hex")}${ext}`);
}

async function probeDurationSec(inputPath) {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ],
    { maxBuffer: 1024 * 1024 }
  );
  const n = parseFloat(String(stdout).trim());
  return Number.isFinite(n) ? n : null;
}

function stemForGifDownloadName(originalName) {
  if (!originalName || typeof originalName !== "string") return "telegram-gif";
  let s = originalName.replace(/[/\\]/g, "_");
  s = s.replace(/(\.(gif|mp4|webm|mov))+$/gi, "");
  return s || "telegram-gif";
}

async function mp4ToGif(inputPath, outputPath) {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-i",
      inputPath,
      "-vf",
      "fps=12,scale=min(480\\,iw):-1:flags=lanczos," +
        "split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse",
      "-loop",
      "0",
      outputPath,
    ],
    { maxBuffer: 50 * 1024 * 1024 }
  );
}

async function assertGifFile(path) {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=format_name", "-of", "default=noprint_wrappers=1:nokey=1", path],
    { maxBuffer: 64 * 1024 }
  );
  const fmt = String(stdout).trim().toLowerCase();
  if (!fmt.includes("gif")) {
    throw new Error(`ffprobe: ожидался gif, получил format_name=${fmt || "?"}`);
  }
}

async function downloadTelegramFile(ctx, fileId) {
  const url = await ctx.telegram.getFileLink(fileId);
  const res = await fetch(url.href);
  if (!res.ok) throw new Error(`Скачивание: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const inPath = tempPath("tgifer-in", ".mp4");
  await fs.writeFile(inPath, buf);
  return inPath;
}

async function safeUnlink(p) {
  if (!p) return;
  try {
    await fs.unlink(p);
  } catch {
    /* ignore */
  }
}

const bot = new Telegraf(BOT_TOKEN);

bot.start((ctx) =>
  ctx.reply(
    [
      "Пришли анимацию («GIF» в Telegram), видео MP4 или файл `.mp4` — отвечу **документом `.gif`** для скачивания.",
      "",
      "Нужны `ffmpeg` и `ffprobe` (в Docker-образе уже есть).",
    ].join("\n")
  )
);

/** Скачивает видео из Telegram, кодирует в GIF, шлёт как document — в чате это файл .gif, а не встроенное видео. */
async function convertTelegramVideoToGifDocument(ctx, fileId, fallbackBaseName) {
  let inPath;
  let outPath;
  try {
    inPath = await downloadTelegramFile(ctx, fileId);
    const dur = await probeDurationSec(inPath);
    if (dur != null && dur > MAX_GIF_DURATION_SEC) {
      await ctx.reply(
        `Слишком длинное видео (~${Math.round(dur)} с). Лимит для GIF: ${MAX_GIF_DURATION_SEC} с. Укороти клип или подними MAX_GIF_DURATION_SEC в .env.`
      );
      return;
    }
    outPath = tempPath("tgifer-out", ".gif");
    await mp4ToGif(inPath, outPath);
    await assertGifFile(outPath);
    const downloadName = `${stemForGifDownloadName(fallbackBaseName)}.gif`;
    const gifBuf = await fs.readFile(outPath);
    await ctx.replyWithDocument(
      Input.fromBuffer(gifBuf, downloadName),
      {
        disable_content_type_detection: true,
      }
    );
  } catch (e) {
    console.error(e);
    await ctx.reply(
      "Не получилось сделать GIF. Проверь, что `ffmpeg` и `ffprobe` установлены, и что файл не битый."
    );
  } finally {
    await safeUnlink(inPath);
    await safeUnlink(outPath);
  }
}

bot.on("animation", async (ctx) => {
  const anim = ctx.message.animation;
  await convertTelegramVideoToGifDocument(ctx, anim.file_id, anim.file_name);
});

bot.on("video", async (ctx) => {
  const v = ctx.message.video;
  const mime = (v.mime_type || "").toLowerCase();
  if (mime && mime !== "video/mp4" && !mime.includes("mp4")) {
    await ctx.reply("Пока обрабатываю только MP4 в GIF. Пришли видео в MP4 или анимацию из Telegram.");
    return;
  }
  await convertTelegramVideoToGifDocument(ctx, v.file_id, v.file_name);
});

bot.on("document", async (ctx) => {
  const doc = ctx.message.document;
  const mime = doc.mime_type || "";
  const name = doc.file_name || "";
  const isMp4 =
    mime === "video/mp4" ||
    mime.endsWith("/mp4") ||
    name.toLowerCase().endsWith(".mp4");
  if (!isMp4) {
    await ctx.reply("Пришли документ в формате MP4, анимацию или видео MP4 — сделаю из него файл `.gif`.");
    return;
  }
  await convertTelegramVideoToGifDocument(ctx, doc.file_id, doc.file_name);
});

bot.catch((err, ctx) => {
  console.error("telegraf error", err);
  return ctx?.reply?.("Внутренняя ошибка.");
});

bot.launch().then(() => console.log("Бот запущен. Ctrl+C — выход."));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
