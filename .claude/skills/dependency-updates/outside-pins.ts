#!/usr/bin/env bun
// Lists the outside pins no package manager raises that have a newer release, per checkout of
// ours: packageManager, toolchain files, CI actions, images and inline tool versions, Dockerfile
// images, Terraform providers, and Git dependencies of others in package.json.
// Usage: bun --no-install outside-pins.ts [--root <dir>]. Prints one tab-separated row per
// outdated pin (repo, kind, file, pin, newest), then an "unread" row per pin whose newest release
// it could not read, and exits 0; 2 on a usage error.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import {
  gitTag,
  imageLatest,
  miseLatest,
  nodeLatest,
  npmLatest,
  numbers,
  outdated,
  providerLatest,
} from "./newest-release.ts";

const args = process.argv.slice(2);
if (args.length && (args[0] !== "--root" || args.length !== 2)) {
  console.error("usage: outside-pins.ts [--root <dir>]");
  process.exit(2);
}
const root = args[1] ?? join(homedir(), "dev/hackersandwizards");
const OURS = /(github\.com|gitlab\.com)[/:]hackersandwizards\//i;

type Pin = { kind: string; file: string; pin: string; read: Promise<string | undefined> };
const readText = (path: string) => readFileSync(path, "utf8");
const present = (dir: string, names: string[]) =>
  names.map((name) => join(dir, name)).filter((path) => existsSync(path));

/** Checkouts of ours, as raise-all finds them: .git a directory, at most three levels down. */
function checkouts(dir: string, depth: number): string[] {
  const dotGit = join(dir, ".git");
  if (existsSync(dotGit) && statSync(dotGit).isDirectory()) {
    const origin = spawnSync("git", ["remote", "get-url", "origin"], {
      cwd: dir,
      encoding: "utf8",
    });
    return OURS.test(origin.stdout ?? "") ? [dir] : [];
  }
  if (!depth) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith("."))
    .flatMap((e) => checkouts(join(dir, e.name), depth - 1));
}

const SKIPPED = new Set(["node_modules", ".git", ".terraform", "dist", "target"]);
function filesMatching(dir: string, match: RegExp, depth = 4): string[] {
  if (!existsSync(dir) || !depth) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = join(dir, e.name);
    if (e.isDirectory()) return SKIPPED.has(e.name) ? [] : filesMatching(at, match, depth - 1);
    return match.test(e.name) ? [at] : [];
  });
}

/** packageManager in package.json. */
function packageManagerPins(dir: string): Pin[] {
  return present(dir, ["package.json"]).flatMap((file) => {
    const pkg = JSON.parse(readText(file)) as { packageManager?: string };
    const [, manager = "", pin = ""] =
      /^(bun|npm|pnpm|yarn)@(\d[\w.]*)/.exec(pkg.packageManager ?? "") ?? [];
    return manager ? [{ kind: "packageManager", file, pin, read: npmLatest(manager) }] : [];
  });
}

const GIT_SPEC = /^(?:git\+)?((?:https|ssh|git):\/\/[^#]+|github:[^#]+)#(?:semver:)?(.+)$/;
/** Git dependencies of others in package.json, pinned to a version tag. */
function gitDependencyPins(dir: string): Pin[] {
  return present(dir, ["package.json"]).flatMap((file) => {
    const pkg = JSON.parse(readText(file)) as Record<string, Record<string, string> | undefined>;
    const specs = ["dependencies", "devDependencies", "optionalDependencies"].flatMap((field) =>
      Object.entries(pkg[field] ?? {}),
    );
    return specs.flatMap(([name, spec]) => {
      const [, url = "", pin = ""] = GIT_SPEC.exec(spec) ?? [];
      if (!url || OURS.test(url) || !numbers(pin)) return [];
      const remote = url.replace(/^github:/, "https://github.com/");
      return [{ kind: `git dependency ${name}`, file, pin, read: gitTag(remote) }];
    });
  });
}

/** The language version files: .nvmrc, .node-version, .python-version, rust-toolchain.toml. */
function languagePins(dir: string): Pin[] {
  const node = present(dir, [".nvmrc", ".node-version"]).map((file) => ({
    kind: "node",
    file,
    pin: readText(file).trim().replace(/^v/, ""),
    read: nodeLatest(),
  }));
  const python = present(dir, [".python-version"]).map((file) => ({
    kind: "python",
    file,
    pin: readText(file).trim(),
    read: miseLatest("python"),
  }));
  const rust = present(dir, ["rust-toolchain.toml"]).flatMap((file) => {
    const channel = /channel\s*=\s*"([^"]+)"/.exec(readText(file))?.[1] ?? "";
    return numbers(channel) ? [{ kind: "rust", file, pin: channel, read: miseLatest("rust") }] : [];
  });
  return [...node, ...python, ...rust];
}

/** The tools .tool-versions and the [tools] table of mise.toml pin. */
function toolPins(dir: string): Pin[] {
  const asdf = present(dir, [".tool-versions"]).flatMap((file) =>
    readText(file)
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .map(([tool = "", pin = ""]) => ({ file, tool, pin })),
  );
  const mise = present(dir, ["mise.toml", ".mise.toml"]).flatMap((file) => {
    const table = /\[tools\]([^[]*)/.exec(readText(file))?.[1] ?? "";
    return [...table.matchAll(/^\s*"?([\w:@/.-]+)"?\s*=\s*"([^"]+)"/gm)].map(
      ([, tool = "", pin = ""]) => ({ file, tool, pin }),
    );
  });
  return [...asdf, ...mise]
    .filter(({ tool, pin }) => tool && pin && !tool.startsWith("#"))
    .map(({ file, tool, pin }) => ({ kind: tool, file, pin, read: miseLatest(tool) }));
}

/** Docker Hub image references a pattern's first group captures, a tag of numbers each. */
function imagePins(file: string, pattern: RegExp): Pin[] {
  return [...readText(file).matchAll(pattern)].flatMap((m) => {
    const ref = /^(?:docker\.io\/)?([a-z0-9][\w./-]*):([\w.-]+)(?:@sha256:\w+)?$/.exec(m[1] ?? "");
    const [, image = "", tag = ""] = ref ?? [];
    // Another registry's host, a variable or an untagged image is left out.
    if (!tag || /^[\w-]+\.[\w.-]+\//.test(image) || !numbers(tag.replace(/-.*/, ""))) return [];
    // Compared without the suffix both tags share: `26.13.1-alpine` against `26.14.0-alpine`.
    const suffix = tag.replace(/^v?\d+(\.\d+)*/, "");
    const pin = tag.replace(/-.*/, "");
    return [{ kind: `image ${image}${suffix}`, file, pin, read: imageLatest(image, tag) }];
  });
}

/** Actions, images and npm tools pinned inside GitHub and GitLab CI files. */
function ciPins(dir: string): Pin[] {
  const ci = [
    ...filesMatching(join(dir, ".github"), /\.ya?ml$/),
    ...present(dir, [".gitlab-ci.yml"]),
  ];
  return ci.flatMap((file) => {
    const body = readText(file);
    const uses = /uses:\s*["']?([\w.-]+\/[\w.-]+)(?:\/[^@\s]*)?@(\S+?)["']?(?:\s+#\s*(\S+))?$/gm;
    const actions = [...body.matchAll(uses)].flatMap(([, action = "", ref = "", comment = ""]) => {
      const pin = numbers(comment) ? comment : ref;
      if (OURS.test(`github.com/${action}/`) || !numbers(pin)) return [];
      return [
        { kind: `action ${action}`, file, pin, read: gitTag(`https://github.com/${action}.git`) },
      ];
    });
    const tool =
      /(?:npm (?:install|i)|npx|bunx|bun add)\b[^\n]*?\s(@?[a-z0-9][\w./-]*)@(\d+\.\d+\.\d+)\b/g;
    const tools = [...body.matchAll(tool)].map(([, name = "", pin = ""]) => ({
      kind: `ci tool ${name}`,
      file,
      pin,
      read: npmLatest(name),
    }));
    return [
      ...actions,
      ...imagePins(file, /(?:image|container):[ \t]*(?:\n\s*name:[ \t]*)?["']?([^\s"'{}$]+)["']?/g),
      ...imagePins(file, /^\s*name:\s*["']?([^\s"'{}$]+:[^\s"']+)["']?\s*$/gm),
      ...tools,
    ];
  });
}

/** The FROM images of Dockerfiles and Containerfiles. */
const dockerfilePins = (dir: string) =>
  filesMatching(dir, /^Dockerfile|\.Dockerfile$|^Containerfile/).flatMap((file) =>
    imagePins(file, /^FROM\s+(?:--platform=\S+\s+)?(\S+)/gim),
  );

/** Terraform providers: each lock file's version, else a constraint's major version. */
function terraformPins(dir: string): Pin[] {
  const locked = filesMatching(dir, /^\.terraform\.lock\.hcl$/).flatMap((file) =>
    [
      ...readText(file).matchAll(
        /provider "registry\.terraform\.io\/([\w-]+\/[\w-]+)" \{\s*version\s*=\s*"([^"]+)"/g,
      ),
    ].map(([, source = "", pin = ""]) => ({
      kind: `terraform ${source}`,
      file,
      pin,
      read: providerLatest(source),
    })),
  );
  const names = new Set(locked.map((pin) => pin.kind));
  const constrained = filesMatching(dir, /\.tf$/).flatMap((file) =>
    [
      ...readText(file).matchAll(
        /source\s*=\s*"(?:registry\.terraform\.io\/)?([\w-]+\/[\w-]+)"\s*\n\s*version\s*=\s*"[~>=^ ]*(\d+)/g,
      ),
    ]
      .filter(([, source = ""]) => !names.has(`terraform ${source}`))
      .map(([, source = "", major = ""]) => ({
        kind: `terraform ${source}`,
        file,
        pin: major,
        read: providerLatest(source),
      })),
  );
  return [...locked, ...constrained];
}

const rows: string[][] = [];
const unread: string[][] = [];
for (const dir of checkouts(root, 3)) {
  const repo = relative(root, dir);
  const pins = [
    packageManagerPins,
    gitDependencyPins,
    languagePins,
    toolPins,
    ciPins,
    dockerfilePins,
    terraformPins,
  ].flatMap((collect) => collect(dir));
  for (const { kind, file, pin, read } of pins) {
    const newest = await read;
    const where = relative(dir, file);
    if (!newest) unread.push(["unread", repo, kind, where, pin]);
    else if (outdated(pin, newest)) rows.push([repo, kind, where, pin, newest]);
  }
}
for (const row of [...rows, ...unread]) console.log(row.join("\t"));
