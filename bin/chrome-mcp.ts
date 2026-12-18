#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cachedChrome, chromeBinary, INSTALL_HINT, NO_KEYCHAIN } from "../lib/chrome.ts";
import { help } from "../lib/help.ts";

help("chrome-mcp");

function seedChromeMcpProfile(seedCookies: string): string | undefined {
  if (!seedCookies || !existsSync(seedCookies)) return undefined;
  const profile = mkdtempSync(join(tmpdir(), "chrome-mcp-profile-"));
  try {
    chmodSync(profile, 0o700);
    const cookieDir =
      process.platform === "darwin"
        ? join(profile, "Default", "Network")
        : join(profile, "Default");
    mkdirSync(cookieDir, { recursive: true, mode: 0o700 });
    const target = join(cookieDir, "Cookies");
    copyFileSync(seedCookies, target);
    chmodSync(target, 0o600);
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      if (existsSync(`${seedCookies}${suffix}`)) {
        copyFileSync(`${seedCookies}${suffix}`, `${target}${suffix}`);
        chmodSync(`${target}${suffix}`, 0o600);
      }
    }
    return profile;
  } catch (error) {
    rmSync(profile, { recursive: true, force: true });
    throw error;
  }
}

// Any cached build before a download of about 570 MB, which the server's start waits for: a
// browser an agent drives needs no pinned build, a test comparing pixels does.
const chrome =
  process.env.CHROME_BINARY || cachedChrome() || cachedChrome({ anyBuild: true }) || chromeBinary();
if (!chrome) {
  console.error(`[chrome-mcp] ${INSTALL_HINT}`);
  process.exit(1);
}
const pkg = import.meta.resolve("chrome-devtools-mcp/package.json");
const {
  default: { bin },
} = await import("chrome-devtools-mcp/package.json", { with: { type: "json" } });
const entry = bin["chrome-devtools-mcp"];
if (typeof entry !== "string") {
  console.error("[chrome-mcp] chrome-devtools-mcp names no bin of that name");
  process.exit(1);
}
const extraArgs = process.argv.slice(2);
const overridesProfile = extraArgs.some((arg) =>
  /^--(?:userDataDir|user-data-dir|isolated|browserUrl|browser-url|wsEndpoint|ws-endpoint|autoConnect|auto-connect)(?:=|$)/.test(
    arg,
  ),
);
const seededProfile = overridesProfile
  ? undefined
  : seedChromeMcpProfile(process.env.CHROME_MCP_SEED_COOKIES ?? "");
const profileArgs = seededProfile ? [`--userDataDir=${seededProfile}`] : ["--isolated"];
const removeSeededProfile = () => {
  if (seededProfile) rmSync(seededProfile, { recursive: true, force: true });
};
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL(entry, pkg)),
    `--executablePath=${chrome}`,
    "--headless",
    ...profileArgs,
    "--viewport=1920x1080",
    "--no-performance-crux",
    "--no-usage-statistics",
    ...NO_KEYCHAIN.map((arg) => `--chromeArg=${arg}`),
    ...extraArgs,
  ],
  { stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill(signal));
process.on("exit", removeSeededProfile);
server.on("exit", (code) => {
  removeSeededProfile();
  process.exit(code ?? 1);
});
