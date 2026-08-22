#!/usr/bin/env node
/**
 * Keeps the news tracker alive. Restarts on crash, and kills/restarts
 * if http://127.0.0.1:8790 stops answering.
 *
 *   node watchdog.mjs
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { execSync, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 8790);
const HEALTH_MS = 20_000;
const MAX_BACKOFF_MS = 15_000;
const LOG_PATH = join(ROOT, "data", "watchdog.log");

let child = null;
let starting = false;
let backoffMs = 1000;
let lastOk = Date.now();
let restarts = 0;
let stop = false;

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  console.log(`[watchdog] ${line}`);
  try {
    mkdirSync(dirname(LOG_PATH), { recursive: true });
    appendFileSync(LOG_PATH, `${msg}\n`);
  } catch {
    /* ignore log IO */
  }
}

function pidsOnPort(port) {
  try {
    const out = execSync("netstat -ano", { encoding: "utf8", windowsHide: true });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes(`:${port} `) || !line.includes("LISTENING")) continue;
      const pid = line.trim().split(/\s+/).pop();
      if (pid && pid !== "0" && pid !== String(process.pid)) pids.add(pid);
    }
    return [...pids];
  } catch {
    return [];
  }
}

function killPid(pid) {
  try {
    execSync(`taskkill /PID ${pid} /T /F`, { stdio: "ignore", windowsHide: true });
  } catch {
    /* already gone */
  }
}

function freePort() {
  for (const pid of pidsOnPort(PORT)) {
    log(`freeing ${HOST}:${PORT} (pid ${pid})`);
    killPid(pid);
  }
}

function spawnServer() {
  if (stop || starting) return;
  starting = true;
  freePort();
  log(`starting tracker (restarts=${restarts})`);
  const proc = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    env: { ...process.env, PORT: String(PORT) },
  });
  child = proc;
  proc.on("exit", (code, signal) => {
    if (child !== proc) return;
    child = null;
    starting = false;
    if (stop) return;
    restarts += 1;
    log(`exited code=${code} signal=${signal || "-"} — restart in ${backoffMs}ms`);
    setTimeout(spawnServer, backoffMs);
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  });
  proc.on("spawn", () => {
    starting = false;
    lastOk = Date.now();
  });
}

async function healthy() {
  try {
    const res = await fetch(`http://${HOST}:${PORT}/api/status`, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json" },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function healthLoop() {
  while (!stop) {
    await new Promise((r) => setTimeout(r, HEALTH_MS));
    if (stop || starting || !child) continue;
    if (Date.now() - lastOk < 8000) continue;
    if (await healthy()) {
      backoffMs = 1000;
      lastOk = Date.now();
      continue;
    }
    log("health check failed — killing hung process");
    const pid = child.pid;
    child = null;
    if (pid) killPid(pid);
    freePort();
  }
}

function shutdown() {
  stop = true;
  log("stopping");
  if (child?.pid) killPid(child.pid);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

log(`guarding http://${HOST}:${PORT}`);
spawnServer();
healthLoop().catch((err) => log(`health loop died: ${err.message}`));
