// The newest release of each kind of outside pin, read once per name, and the version comparison
// outside-pins.ts makes. A reader answers undefined where the source could not be reached.
import { spawnSync } from "node:child_process";

/** A release version's numbers, or undefined for a prerelease, a channel or a commit. */
export const numbers = (version: string) =>
  /^v?\d+(\.\d+)*$/.test(version) ? version.replace(/^v/, "").split(".").map(Number) : undefined;

const newer = (a: number[], b: number[]) => {
  for (let at = 0; at < Math.max(a.length, b.length); at++)
    if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) > (b[at] ?? 0);
  return false;
};

/** The highest release among versions, a prerelease left out. */
export function highest(versions: string[]) {
  let best: string | undefined;
  for (const version of versions) {
    const n = numbers(version);
    if (n && (!best || newer(n, numbers(best) ?? []))) best = version;
  }
  return best;
}

/** Whether newest is past the pin at the pin's own precision: `v4` is current at v4.9.1. */
export function outdated(pin: string, newest: string) {
  const p = numbers(pin);
  const n = numbers(newest);
  return !!p && !!n && newer(n.slice(0, p.length), p);
}

/** A registry that refuses, times out, is out of reach or answers without JSON leaves a pin unread. */
const unreachable = (error: unknown) =>
  error instanceof TypeError ||
  error instanceof SyntaxError ||
  (error instanceof DOMException && error.name === "TimeoutError");

const cache = new Map<string, Promise<string | undefined>>();
const once = (key: string, read: () => Promise<string | undefined>) => {
  const known = cache.get(key);
  if (known) return known;
  const reading = read().catch((error: unknown) => {
    if (unreachable(error)) return undefined;
    throw error;
  });
  cache.set(key, reading);
  return reading;
};

async function json<T>(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  return response.ok ? ((await response.json()) as T) : undefined;
}

export const npmLatest = (name: string) =>
  once(`npm:${name}`, async () => {
    return (await json<{ version?: string }>(`https://registry.npmjs.org/${name}/latest`))?.version;
  });

export const gitTag = (url: string) =>
  once(`git:${url}`, async () => {
    const out = spawnSync("git", ["ls-remote", "--tags", "--refs", url], {
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).stdout;
    return highest((out ?? "").split("\n").map((line) => line.replace(/^.*refs\/tags\//, "")));
  });

export const nodeLatest = () =>
  once("node", async () => {
    const list = await json<{ version: string }[]>("https://nodejs.org/dist/index.json");
    return highest((list ?? []).map((entry) => entry.version.replace(/^v/, "")));
  });

export const miseLatest = (tool: string) =>
  once(`mise:${tool}`, async () => {
    const out = spawnSync("mise", ["latest", tool], { encoding: "utf8", timeout: 30_000 });
    return out.status === 0 ? out.stdout.trim() || undefined : undefined;
  });

/** The newest tag of a Docker Hub image with the shape of the pinned tag, without its suffix: as
 * many numbers, the same suffix (`26.13.1-alpine` against other `-alpine` tags). */
export function imageLatest(image: string, tag: string) {
  const suffix = tag.replace(/^v?\d+(\.\d+)*/, "");
  const parts = tag.slice(0, tag.length - suffix.length).split(".").length;
  return once(`image:${image}:${parts}:${suffix}`, async () => {
    const repo = image.includes("/") ? image : `library/${image}`;
    const auth = await json<{ token: string }>(
      `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`,
    );
    const list = await json<{ tags: string[] }>(
      `https://registry-1.docker.io/v2/${repo}/tags/list?n=100000`,
      { Authorization: `Bearer ${auth?.token ?? ""}` },
    );
    const same = (list?.tags ?? [])
      .filter((t) => t.endsWith(suffix))
      .map((t) => t.slice(0, t.length - suffix.length))
      .filter((t) => numbers(t)?.length === parts);
    return highest(same);
  });
}

export const providerLatest = (source: string) =>
  once(`tf:${source}`, async () => {
    const body = await json<{ versions: { version: string }[] }>(
      `https://registry.terraform.io/v1/providers/${source}/versions`,
    );
    return highest((body?.versions ?? []).map((v) => v.version));
  });
