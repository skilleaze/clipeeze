// Renders Claude-written HTML designs: posters to PNG, motion graphics to MP4.
// Pages run in headless Chromium with network blocked except Google Fonts and inline data.
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { existsSync, promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import path from "node:path";

const CANDIDATES = [process.env.CHROMIUM_PATH, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].filter(Boolean);
const EXEC = CANDIDATES.find(p => existsSync(p));
export const renderAvailable = !!EXEC;

let browserP = null;
async function browser() {
  if (!browserP) {
    browserP = puppeteer.launch({
      executablePath: EXEC, headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--font-render-hinting=none", "--hide-scrollbars", "--mute-audio"],
    }).catch(e => { browserP = null; throw e; });
    (await browserP).on("disconnected", () => { browserP = null; });
  }
  return browserP;
}

// Only one render at a time keeps memory predictable on a small server.
let chain = Promise.resolve();
const serial = fn => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

const ALLOWED = /^(data:|blob:|about:|https:\/\/fonts\.(googleapis|gstatic)\.com\/)/;

async function openPage(html, width, height) {
  const b = await browser();
  const page = await b.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on("request", r => (ALLOWED.test(r.url()) || r.url() === "about:blank") ? r.continue() : r.abort());
  await page.setJavaScriptEnabled(true);
  await page.setContent(html, { waitUntil: "load", timeout: 30_000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.evaluate(() => Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })))).catch(() => {});
  return page;
}

export function renderPoster(html, width, height) {
  return serial(async () => {
    const page = await openPage(html, width, height);
    try {
      await page.evaluate(() => {
        // Show the finished state of any entrance animations.
        for (const a of document.getAnimations()) { try { a.finish(); } catch { a.pause(); } }
      });
      await new Promise(r => setTimeout(r, 150));
      return await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
    } finally { await page.close().catch(() => {}); }
  });
}

/** Frame-accurate capture: every animation is paused and seeked to each frame time. */
export function renderMotion(html, width, height, seconds, fps, onProgress) {
  return serial(async () => {
    const page = await openPage(html, width, height);
    const frames = Math.round(seconds * fps);
    const file = path.join(tmpdir(), `clipeeze-motion-${randomUUID()}.mp4`);
    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
    let err = "";
    ff.stderr.on("data", d => { err += d; });
    const done = new Promise((res, rej) => ff.on("close", async code => {
      if (code !== 0) return rej(new Error(`ffmpeg failed: ${err.slice(0, 300)}`));
      try { res(await fsp.readFile(file)); } catch (e) { rej(e); } finally { fsp.unlink(file).catch(() => {}); }
    }));
    try {
      await page.evaluate(() => { for (const a of document.getAnimations()) a.pause(); });
      for (let i = 0; i < frames; i++) {
        const t = i / fps;
        await page.evaluate(ms => {
          if (typeof window.__seek === "function") { try { window.__seek(ms / 1000); } catch { /* design hook failed */ } }
          for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; }
        }, t * 1000);
        const jpg = await page.screenshot({ type: "jpeg", quality: 92, clip: { x: 0, y: 0, width, height }, optimizeForSpeed: true });
        if (!ff.stdin.write(jpg)) await new Promise(r => ff.stdin.once("drain", r));
        if (onProgress && i % 15 === 0) onProgress(i / frames);
      }
      ff.stdin.end();
      return await done;
    } catch (e) { try { ff.kill("SIGKILL"); } catch { /* gone */ } throw e; }
    finally { await page.close().catch(() => {}); }
  });
}
