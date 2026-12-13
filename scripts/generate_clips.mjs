#!/usr/bin/env node
/**
 * generate_clips.mjs — generate video clips from a shoot script using
 * Alibaba Cloud Model Studio happywan (Wan 3.0 all-in-one reference model).
 *
 * Supports the full happywan surface:
 *   - text-to-video          (prompt only)
 *   - image-to-video         (first_frame / last_frame)
 *   - reference-to-video     (reference_image + reference_video + reference_audio)
 *   - video editing / extend (reference_video with reference_task_type edit/extend)
 *
 * For each scene, submits an async task, polls until it succeeds, and downloads
 * the MP4 to media/.
 *
 * Usage:
 *   node scripts/generate_clips.mjs <shoot-script.json> [--start N] [--only "1,3"] [--force]
 *
 * Environment (.env in the project root, loaded automatically):
 *   DASHSCOPE_API_KEY   (required)  Model Studio API key (sk-...)
 *   WAN_REGION          (required)  ap-southeast-1 | cn-beijing | us-east-1 | ap-northeast-1 | eu-central-1 | cn-hongkong
 *   WAN_WORKSPACE_ID    (required)  workspace id (happywan REQUIRES the workspace domain)
 *   WAN_MODEL           (optional)  happywan (default) | happywan-prime | happywan-prime-us
 *   WAN_POLL_INTERVAL_MS(optional)  default 15000
 *
 * Base URL is built as: https://{WAN_WORKSPACE_ID}.{WAN_REGION}.maas.aliyuncs.com/api/v1
 *
 * Shoot-script JSON schema:
 * {
 *   "id": "reel-id",
 *   "defaults": { "resolution": "720P", "ratio": "9:16", "duration": 5, "reference_task_type": "auto" },
 *   "media": [                                  // optional reel-level references (applied to every scene)
 *     { "type": "reference_image", "url": "assets/dog_a.png" },   // -> "Image 1"
 *     { "type": "reference_image", "url": "assets/dog_b.png" },   // -> "Image 2"
 *     { "type": "reference_audio", "url": "assets/original.mp3" } // -> "Audio 1"
 *   ],
 *   "scenes": [
 *     {
 *       "id": 1,
 *       "prompt": "Image 1 [Dog A] does X while Image 2 [Dog B] does Y, saying: \"...\"",
 *       "duration": 4,                          // optional; -1 = smart duration
 *       "media": [ ... ],                       // optional scene-level references
 *       "resolution": "720P", "ratio": "9:16"   // optional overrides
 *     }
 *   ]
 * }
 *
 * Media url supports: http(s)://, oss://, or a local file path (images + audio
 * are auto-converted to base64 data URLs; video must be a URL).
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readFileSync, existsSync, createWriteStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// .env loader (tiny, no deps)
// ---------------------------------------------------------------------------
function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, k, v] = m;
    if (process.env[k] === undefined) {
      process.env[k] = v.replace(/^["']|["']$/g, "").trim();
    }
  }
}
loadEnv(path.join(ROOT, ".env"));

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const API_KEY = process.env.DASHSCOPE_API_KEY?.trim();
const MODEL = process.env.WAN_MODEL || "happywan";
const POLL_INTERVAL_MS = Number(process.env.WAN_POLL_INTERVAL_MS || 15000);
const MEDIA_DIR = path.join(ROOT, "media");

const REGION = process.env.WAN_REGION?.trim();
const WORKSPACE = process.env.WAN_WORKSPACE_ID?.trim();

function resolveBaseUrl() {
  if (process.env.WAN_BASE_URL) return process.env.WAN_BASE_URL.replace(/\/+$/, "");
  if (REGION && WORKSPACE) {
    return `https://${WORKSPACE}.${REGION}.maas.aliyuncs.com/api/v1`;
  }
  fail(
    "happywan requires WAN_REGION + WAN_WORKSPACE_ID (the DashScope classic domain is not supported by happywan)."
  );
}
const BASE = resolveBaseUrl();
const SUBMIT_URL = `${BASE}/services/aigc/video-generation/video-synthesis`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fail(msg) {
  console.error(`\n[wan] ERROR: ${msg}`);
  process.exit(1);
}

function log(...a) {
  console.log("[wan]", ...a);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function headers(json = false) {
  const h = { Authorization: `Bearer ${API_KEY}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

// ---------------------------------------------------------------------------
// Media resolution: local files -> base64 data URLs (images + audio only)
// ---------------------------------------------------------------------------
const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

const VIDEO_EXTS = new Set([".mp4", ".mov"]);

function isRemoteUrl(u) {
  return /^(https?:\/\/|oss:\/\/)/.test(u);
}

function resolveMediaUrl(rawUrl) {
  if (isRemoteUrl(rawUrl)) return rawUrl;
  const file = path.resolve(ROOT, rawUrl);
  if (!existsSync(file)) fail(`media file not found: ${rawUrl} (resolved to ${file})`);
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXTS.has(ext)) {
    fail(
      `video reference "${rawUrl}" must be a URL (http(s):// or oss://) — happywan does not accept base64 video. ` +
        `Upload it to OSS and pass the temporary URL, or host it publicly.`
    );
  }
  const mime = MIME_BY_EXT[ext];
  if (!mime) fail(`unsupported media file type for "${rawUrl}" (ext "${ext}")`);
  const data = readFileSync(file).toString("base64");
  return `data:${mime};base64,${data}`;
}

// Merge reel-level (defaults.media) + scene-level media, dedupe, resolve URLs.
function buildMedia(scene, defaults) {
  const sources = [...(defaults.media || []), ...(scene.media || [])];
  const seen = new Set();
  const out = [];
  for (const m of sources) {
    if (!m || !m.type || !m.url) continue;
    const resolved = resolveMediaUrl(m.url);
    const key = `${m.type}|${resolved}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: m.type, url: resolved });
  }
  return out;
}

function hasRefAudio(media) {
  return media.some((m) => m.type === "reference_audio");
}

function inferTaskType(scene, defaults, media) {
  const explicit = scene.reference_task_type ?? defaults.reference_task_type;
  if (explicit) return explicit;
  const hasRef = media.some((m) => m.type.startsWith("reference_"));
  return hasRef ? "reference" : "auto";
}

// ---------------------------------------------------------------------------
// happywan async task: submit -> poll -> video_url
// ---------------------------------------------------------------------------
async function submitTask(scene, defaults, media) {
  const referenceTaskType = inferTaskType(scene, defaults, media);
  const audio = hasRefAudio(media) ? true : (scene.audio ?? defaults.audio ?? false);

  const params = {
    reference_task_type: referenceTaskType,
    resolution: scene.resolution || defaults.resolution || "720P",
    ratio: scene.ratio || defaults.ratio || "9:16",
    duration: scene.duration ?? defaults.duration ?? 5,
    audio,
    watermark: false,
  };

  const input = { prompt: scene.prompt };
  if (media.length) input.media = media;

  const body = { model: MODEL, input, parameters: params };

  const r = await fetch(SUBMIT_URL, {
    method: "POST",
    headers: { ...headers(true), "X-DashScope-Async": "enable" },
    body: JSON.stringify(body),
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.output?.task_id == null) {
    const code = data.code || r.status;
    const msg = data.message || JSON.stringify(data);
    throw new Error(`submit failed (${code}): ${msg}`);
  }
  return data.output.task_id;
}

async function pollTask(taskId) {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const r = await fetch(`${BASE}/tasks/${taskId}`, { headers: headers(false) });
    const data = await r.json().catch(() => ({}));
    const out = data.output || {};
    const status = out.task_status;

    if (status === "SUCCEEDED") {
      if (!out.video_url) throw new Error("SUCCEEDED but no video_url returned");
      return out.video_url;
    }
    if (status === "FAILED" || status === "CANCELED") {
      throw new Error(`task ${status}: ${out.code || ""} ${out.message || ""}`.trim());
    }
    if (status === "UNKNOWN") {
      throw new Error("task is UNKNOWN (expired or does not exist)");
    }
    log(`  scene task ${taskId}: ${status} — waiting ${POLL_INTERVAL_MS / 1000}s…`);
    await sleep(POLL_INTERVAL_MS);
  }
}

async function download(url, dest) {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`download failed (${r.status})`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(dest));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const scriptPath = process.argv.slice(2).find((a) => !a.startsWith("-"));
  if (!scriptPath) fail("usage: node scripts/generate_clips.mjs <shoot-script.json>");
  if (!API_KEY) fail("DASHSCOPE_API_KEY is not set (put it in .env)");

  const raw = JSON.parse(await readFile(path.resolve(scriptPath), "utf8"));
  const defaults = raw.defaults || {};
  const scenes = raw.scenes || [];
  if (!scenes.length) fail("shoot script has no scenes");

  const onlyIdx = process.argv.indexOf("--only");
  let only = null;
  if (onlyIdx !== -1 && process.argv[onlyIdx + 1]) {
    only = new Set(process.argv[onlyIdx + 1].split(",").map((s) => s.trim()));
  }

  await mkdir(MEDIA_DIR, { recursive: true });

  log(`base   = ${BASE}`);
  log(`model  = ${MODEL}`);
  log(`scenes = ${scenes.length}`);

  const results = [];
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const sid = String(scene.id ?? i + 1);
    if (only && !only.has(sid)) {
      log(`skip scene ${sid} (not in --only)`);
      continue;
    }
    const outFile = path.join(MEDIA_DIR, `scene_${String(sid).padStart(2, "0")}.mp4`);
    if (existsSync(outFile) && !process.argv.includes("--force")) {
      log(`scene ${sid}: already cached at ${outFile} — skipping (use --force to regenerate)`);
      results.push({ id: sid, file: outFile });
      continue;
    }

    const media = buildMedia(scene, defaults);
    log(`scene ${sid}: submitting (task=${inferTaskType(scene, defaults, media)}, media=${media.length})…`);
    try {
      const taskId = await submitTask(scene, defaults, media);
      log(`scene ${sid}: task ${taskId} submitted`);
      const url = await pollTask(taskId);
      await download(url, outFile);
      log(`scene ${sid}: done -> ${outFile}`);
      results.push({ id: sid, file: outFile, video_url: url });
    } catch (e) {
      log(`scene ${sid}: FAILED — ${e.message}`);
      results.push({ id: sid, error: e.message });
    }
  }

  const summary = { base: BASE, model: MODEL, results };
  await writeFile(path.join(ROOT, "media", "clips.json"), JSON.stringify(summary, null, 2));
  log(`summary written to media/clips.json`);

  const failed = results.filter((r) => r.error);
  if (failed.length) {
    log(`${failed.length} scene(s) failed — see media/clips.json`);
    process.exit(1);
  }
  log(`all ${results.length} scene(s) complete.`);
}

main().catch((e) => {
  console.error("[wan] fatal:", e);
  process.exit(1);
});
