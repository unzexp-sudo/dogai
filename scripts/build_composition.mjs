#!/usr/bin/env node
/**
 * build_composition.mjs — turn a shoot-script + generated clips into a
 * HyperFrames composition (projects/<id>/index.html) for rendering.
 *
 * Usage:
 *   node scripts/build_composition.mjs <shoot-script.json>
 *
 * Reads media/clips.json for each scene's downloaded file, copies it into the
 * project's media/ folder, ffprobes its exact duration, and lays the clips out
 * sequentially on a 9:16 stage with a timed caption per scene. The output is a
 * static (no-JS) composition: captions are timed clips, transitions are hard
 * cuts. Rendering needs no timeline registry.
 */

import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function fail(msg) {
  console.error(`\n[build] ERROR: ${msg}`);
  process.exit(1);
}
function log(...a) {
  console.log("[build]", ...a);
}

function ffprobeDuration(file) {
  try {
    const out = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
      { encoding: "utf8" }
    );
    const d = parseFloat(out.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function main() {
  const scriptPath = process.argv.slice(2).find((a) => !a.startsWith("-"));
  if (!scriptPath) fail("usage: node scripts/build_composition.mjs <shoot-script.json>");

  const shoot = JSON.parse(await readFile(path.resolve(scriptPath), "utf8"));
  const id = shoot.id || "reel";
  const defaults = shoot.defaults || {};
  const scenes = shoot.scenes || [];
  if (!scenes.length) fail("shoot script has no scenes");

  const width = shoot.width || defaults.width || 1080;
  const height = shoot.height || defaults.height || 1920;
  const fps = shoot.fps || defaults.fps || 30;

  const clipsPath = path.join(ROOT, "media", "clips.json");
  const clips = existsSync(clipsPath) ? JSON.parse(await readFile(clipsPath, "utf8")) : { results: [] };
  const clipByScene = new Map((clips.results || []).map((r) => [String(r.id), r]));

  const projectDir = path.join(ROOT, "projects", id);
  const projectMedia = path.join(projectDir, "media");
  await mkdir(projectMedia, { recursive: true });

  // Lay out clips sequentially, copying media into the project and ffprobing.
  const segments = [];
  let t = 0;
  for (const scene of scenes) {
    const sid = String(scene.id);
    const clip = clipByScene.get(sid);
    const file = clip?.file;
    let dur = Number(scene.duration ?? defaults.duration ?? 5);
    let src = null;

    if (file && existsSync(file)) {
      const basename = `scene_${sid.padStart(2, "0")}.mp4`;
      const dest = path.join(projectMedia, basename);
      await copyFile(file, dest);
      src = `media/${basename}`;
      const real = ffprobeDuration(dest);
      if (real) dur = real;
    } else {
      log(`scene ${sid}: clip file missing — placeholder of ${dur}s (no visuals)`);
    }

    segments.push({
      id: sid,
      start: t,
      duration: dur,
      src,
      caption: scene.caption || "",
      position: scene.caption_position || defaults.caption_position || "lower",
    });
    t += dur;
  }
  const total = t;

  const captionPos = {
    top: "top: 120px;",
    middle: "top: 50%; transform: translateY(-50%);",
    lower: "bottom: 140px;",
  };

  const parts = [];
  parts.push(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; background: #000; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: #000; }
  video.clip { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .caption {
    position: absolute; left: 0; right: 0; padding: 0 ${Math.round(width * 0.06)}px;
    text-align: center; color: #fff; font-weight: 800;
    font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
    font-size: ${Math.round(height * 0.045)}px; line-height: 1.15;
    text-transform: uppercase; letter-spacing: 0.02em;
    text-shadow: 0 2px 12px rgba(0,0,0,0.85), 0 0 4px rgba(0,0,0,0.9);
  }
</style>
</head>
<body>
<div id="stage" data-composition-id="${esc(id)}" data-width="${width}" data-height="${height}" data-fps="${fps}" data-duration="${total.toFixed(3)}" data-no-timeline>`);

  for (const s of segments) {
    if (s.src) {
      parts.push(`  <video id="scene-${esc(s.id)}" class="clip" data-start="${s.start.toFixed(3)}" data-duration="${s.duration.toFixed(3)}" data-track-index="0" src="${esc(s.src)}" muted playsinline></video>`);
    }
    if (s.caption) {
      const pos = captionPos[s.position] || captionPos.lower;
      parts.push(`  <div id="caption-${esc(s.id)}" class="caption clip" data-start="${s.start.toFixed(3)}" data-duration="${s.duration.toFixed(3)}" data-track-index="1" style="${pos}">${esc(s.caption)}</div>`);
    }
  }

  parts.push(`</div>
</body>
</html>`);

  await writeFile(path.join(projectDir, "index.html"), parts.join("\n"));

  const summary = {
    projectDir,
    width,
    height,
    fps,
    totalSeconds: +total.toFixed(3),
    scenes: segments.map((s) => ({ id: s.id, start: +s.start.toFixed(3), duration: +s.duration.toFixed(3), caption: s.caption })),
  };
  await writeFile(path.join(projectDir, "composition.json"), JSON.stringify(summary, null, 2));
  log(`wrote ${path.join(projectDir, "index.html")} (${summary.totalSeconds}s, ${segments.length} scene(s))`);
}

main().catch((e) => {
  console.error("[build] fatal:", e);
  process.exit(1);
});
