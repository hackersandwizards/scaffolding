// The pre-commit check every repository runs as `bun run check:staged`: the staged secret scan, then
// `prettier --check`, `eslint` and `stylelint` on the staged files. Check, never write: re-staging a
// rewritten file would sweep another session's unstaged lines in that file into this commit. A file
// whose working tree differs from the index is checked from the index on stdin, so those unstaged
// lines neither pass nor block this commit. A repository defining a `check:skills` script also
// runs it whenever the index touches `.claude/`; that validator reads the working tree.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";

function refuseCommit(message: string): never {
  console.error(`[check:staged] ${message}`);
  process.exit(1);
}

// betterleaks 2 reads no index: it scans the added lines of the staged patch git writes, with the
// flags its docs name so repository diff settings cannot change the patch.
const patch = spawnSync(
  "git",
  [
    "diff",
    "--cached",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
  ],
  { maxBuffer: Infinity, stdio: ["ignore", "pipe", "inherit"] },
);
const scan = spawnSync(
  "betterleaks",
  ["stdin", "--git-diff", "--redact", "--no-banner", "--log-level", "warn"],
  { input: patch.stdout ?? "", stdio: ["pipe", "inherit", "inherit"] },
);
if (scan.error) refuseCommit("betterleaks not found: brew install betterleaks (2 or newer)");
if (patch.status !== 0) refuseCommit("git diff --cached failed");
if (scan.status !== 0) process.exit(1);

function jsonMember(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;
}

function packageScripts(manifest: unknown): object {
  const scripts = jsonMember(manifest, "scripts");
  return scripts !== null && typeof scripts === "object" && !Array.isArray(scripts) ? scripts : {};
}

const pkg: unknown = JSON.parse(stagedContent("package.json").toString("utf8"));
const scripts = packageScripts(pkg);
// Deletions count: removing a file can break a link the validator checks. Any status but 0
// (no change) runs it, so a failing git diff fails closed.
const claudeStaged =
  spawnSync("git", ["diff", "--cached", "--quiet", "--", ".claude"]).status !== 0;
if (claudeStaged) {
  const workingScripts = existsSync("package.json")
    ? packageScripts(JSON.parse(readFileSync("package.json", "utf8")))
    : {};
  const changed = Object.keys({ ...scripts, ...workingScripts }).find(
    (name) => jsonMember(scripts, name) !== jsonMember(workingScripts, name),
  );
  if (changed !== undefined)
    refuseCommit(
      `package.json script differs between index and working tree: ${JSON.stringify(changed)}`,
    );
}
// The script's former name would otherwise turn the validation off without a word.
if (claudeStaged && jsonMember(scripts, "validate:skills") && !jsonMember(scripts, "check:skills"))
  refuseCommit("rename the script validate:skills to check:skills: check-staged runs check:skills");
const checkSkills = Boolean(jsonMember(scripts, "check:skills")) && claudeStaged;

const listed = spawnSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z"], {
  encoding: "utf8",
});
if (listed.status !== 0) refuseCommit("git diff --cached failed");
const staged = listed.stdout.split("\0").filter(Boolean);
if (staged.length === 0 && !checkSkills) process.exit(0);
// Listing both sides of an unstaged rename keeps its staged source on the stdin path.
const unstaged = spawnSync("git", ["diff", "--no-renames", "--name-only", "-z"], {
  encoding: "utf8",
});
if (unstaged.status !== 0) refuseCommit("git diff failed");
const differs = new Set(unstaged.stdout.split("\0"));
const partial = staged.filter((path) => differs.has(path));
const whole = staged.filter((path) => !differs.has(path));

// Prettier and eslint get every staged path and skip what their own config ignores; stylelint gets
// the CSS and Astro ones scaffolding's styles step lints and skips what .gitignore ignores, so this
// and `bun run check` judge the same files. That step's glob skips dot segments and node_modules; a
// staged path is named explicitly, so the filter drops them here.
const styleGlob = new Bun.Glob("**/*.{css,astro}");
const mine = (tool: string, paths: string[]) =>
  tool === "stylelint"
    ? paths.filter((path) => styleGlob.match(path) && !/(^|\/)(\.|node_modules\/)/.test(path))
    : paths;
const tools: Record<string, string[]> = {
  prettier: [
    "--check",
    "--ignore-unknown",
    "--no-error-on-unmatched-pattern",
    "--log-level",
    "warn",
  ],
  eslint: ["--cache", "--no-warn-ignored", "--no-error-on-unmatched-pattern"],
  stylelint: [
    ...(existsSync("stylelint.config.js") ? ["--config", "stylelint.config.js"] : []),
    "--allow-empty-input",
    "--ignore-path",
    ".gitignore",
    "--formatter",
    "compact",
  ],
};
const stdinFlags: Record<string, (path: string) => string[]> = {
  // No --check: prettier --check on stdin exits 0 on a syntax error. The output is compared instead.
  prettier: (path) => ["--ignore-unknown", "--log-level", "warn", "--stdin-filepath", path],
  eslint: (path) => ["--cache", "--no-warn-ignored", "--stdin", "--stdin-filename", path],
  stylelint: (path) => [...tools.stylelint, "--stdin", "--stdin-filename", path],
};

// Chunked: a commit touching most of a repository passes more path bytes than ARG_MAX holds.
const chunks: string[][] = [[]];
let bytes = 0;
for (const path of whole) {
  if (bytes + path.length > 100_000) {
    chunks.push([]);
    bytes = 0;
  }
  chunks[chunks.length - 1].push(path);
  bytes += path.length + 1;
}

// Bounded to the core count: unbounded, 400 partly staged files started 400 processes on 16 cores.
let free = availableParallelism();
const waiting: (() => void)[] = [];
type ToolRun = { out: string; code: number; stdout: Buffer };

async function runStagedTool(
  start: () => ChildProcessWithoutNullStreams,
  stdin?: Buffer,
): Promise<ToolRun> {
  if (free === 0) await new Promise<void>((go) => waiting.push(go));
  else free--;
  const result = await new Promise<ToolRun>((done) => {
    const child = start();
    // A child that exits before reading stdin raises EPIPE: caught so it cannot crash the check, and
    // counted as a failure so an unread file never passes.
    let unread = false;
    child.stdin.on("error", () => (unread = true));
    child.stdin.end(stdin);
    let out = "";
    const stdout: Buffer[] = [];
    child.stdout.on("data", (data: Buffer) => stdout.push(data));
    child.stderr.on("data", (data: Buffer) => (out += data.toString()));
    child.on("error", (error) =>
      done({ out: `${String(error)}\n`, code: 1, stdout: Buffer.alloc(0) }),
    );
    child.on("close", (code) => {
      const output = Buffer.concat(stdout);
      done({
        out: `${output}${out}`,
        code: unread ? code || 1 : (code ?? 1),
        stdout: output,
      });
    });
  });
  const next = waiting.shift();
  if (next) next();
  else free++;
  return result;
}

function stagedContent(path: string): Buffer {
  // spawnSync's default maxBuffer cuts a file over about 1 MB off without failing.
  const shown = spawnSync("git", ["show", `:${path}`], { maxBuffer: Infinity });
  if (shown.status !== 0) refuseCommit(`git show :${path} failed`);
  return shown.stdout;
}

// Output equal to the input is formatted, a blank file included. Otherwise prettier prints nothing
// for a file it has no parser for, which passes, and also formats a whitespace-only file it can
// parse to nothing, which fails, so a whitespace-only one asks which it is.
async function prettierPasses(input: Buffer, r: ToolRun, fileInfo: () => Promise<ToolRun>) {
  if (r.code) return false;
  if (r.stdout.equals(input)) return true;
  if (r.stdout.length) return false;
  if (/\S/.test(`${input}`)) return true;
  const info = await fileInfo();
  return !info.code && jsonMember(JSON.parse(`${info.stdout}`), "inferredParser") === null;
}

// Each tool with a staged file to judge runs unless scaffolding.skip gives its gate step a reason (a
// non-blank string, so `false` or `0` gives none), declared or not. Every install is checked before
// any run starts, so a refusal leaves no tool running.
const gateStep: Record<string, string> = {
  prettier: "format",
  eslint: "lint",
  stylelint: "styles",
};
const skip = jsonMember(jsonMember(pkg, "scaffolding"), "skip");
const active = Object.entries(tools).filter(([tool]) => {
  const reason = jsonMember(skip, gateStep[tool]);
  return mine(tool, staged).length && !(typeof reason === "string" && reason.trim());
});
for (const [tool] of active)
  // Fail closed: a checkout without `bun install`, such as a fresh worktree, or a repository that
  // never installed the tool, would pass every file.
  if (!existsSync(`node_modules/.bin/${tool}`))
    refuseCommit(
      `${tool} not installed: pin it and bun install, or scaffolding.skip.${gateStep[tool]} in package.json with a reason`,
    );
const runs = active.flatMap(([tool, flags]) => {
  const bin = `node_modules/.bin/${tool}`;
  return [
    ...chunks
      .map((paths) => mine(tool, paths))
      .filter((paths) => paths.length)
      .map((paths) => {
        const args = [...flags, ...paths];
        const env = process.env;
        return runStagedTool(() => spawn(bin, args, { env }));
      }),
    ...mine(tool, partial).map(async (path) => {
      const input = stagedContent(path);
      const args = stdinFlags[tool](path);
      const env = process.env;
      const r = await runStagedTool(() => spawn(bin, args, { env }), input);
      if (
        tool === "prettier"
          ? await prettierPasses(input, r, () => {
              const infoArgs = ["--file-info", path];
              const infoEnv = process.env;
              return runStagedTool(() => spawn(bin, infoArgs, { env: infoEnv }));
            })
          : !r.code
      )
        return { out: "", code: 0 };
      const why = tool === "prettier" && !r.code ? "not formatted\n" : r.out;
      return {
        out: `[check:staged] ${tool}: ${path} as staged\n${why}`,
        code: r.code || 1,
      };
    }),
  ];
});
if (checkSkills) {
  // An inherited scope could narrow validation to none. Deletions can break links too.
  const all = spawnSync("git", ["diff", "--cached", "--no-renames", "--name-only", "-z"], {
    encoding: "utf8",
  });
  if (all.status !== 0) refuseCommit("git diff --cached failed");
  const bun = process.execPath;
  const env = {
    ...process.env,
    VALIDATE_SKILLS_PATHS: all.stdout.split("\0").filter(Boolean).join("\n"),
  };
  runs.push(runStagedTool(() => spawn(bun, ["run", "check:skills"], { env })));
}

// Concurrent for speed, reported in a fixed order so the output reads the same on every run.
let failed = false;
for (const { out, code } of await Promise.all(runs)) {
  process.stderr.write(out);
  failed ||= code !== 0;
}
process.exit(failed ? 1 : 0);
