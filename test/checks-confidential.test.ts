import { afterAll, describe, test, expect, beforeAll, assert } from "vitest";
import { join } from "node:path";
import sharp from "sharp";
import {
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
  readdirSync,
  cpSync,
  symlinkSync,
  existsSync,
  openSync,
  closeSync,
  utimesSync,
  realpathSync,
} from "node:fs";
import { jsonObject } from "../lib/repo.ts";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { defined } from "../lib/defined.js";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import {
  PNG,
  bin,
  containingText,
  lines,
  made,
  matchingText,
  prepareCommand,
  prepareGit,
  removeFixture,
  repo,
  run,
  sh,
  temp,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

function writeDocx(file: string, xml: string) {
  const dir = repo({ "word/document.xml": xml });
  prepareGit(dir, ["archive", "--format=zip", "--output", file, "HEAD", "word"]);
}

describe("check-confidential", () => {
  const names = join(temp(), "names.txt");
  writeFileSync(names, "Acme Widgets GmbH\nJane Q Doe\nZYX\nEvery\n");
  const list = join(temp(), "list.json");
  const buildStarted = Date.now();
  writeFileSync(list, run(temp(), [bin("check-confidential"), "build", names]).out);
  const buildFinished = Date.now();
  const env = { SCAFFOLDING_CONFIDENTIAL_TERMS: list, CI: "" };

  test("the list holds hashes, not names, drops dictionary words and carries its build time", () => {
    const text = readFileSync(list, "utf8");
    expect(text).not.toMatch(/acme|jane|zyx/i);
    expect(jsonObject(text).hashes).toHaveLength(4);
    const built = Date.parse(String(jsonObject(text).built));
    expect(built).toBeGreaterThanOrEqual(buildStarted);
    expect(built).toBeLessThanOrEqual(buildFinished);
  });

  test("a term the public text already carries is left out, its legal-form variant too", () => {
    const pub = join(temp(), "public.txt");
    writeFileSync(pub, "<p>Our clients include Acme Widgets.</p>");
    const r = spawnSync(
      process.execPath,
      [bin("check-confidential"), "build", "-", "--public", pub],
      {
        input: "Acme Widgets GmbH\nJane Q Doe\n",
        encoding: "utf8",
      },
    );
    expect(jsonObject(r.stdout).hashes).toHaveLength(1);
  });

  test("a staged name goes red, ordinary text stays green", () => {
    const dir = repo({ "package.json": "{}", "a.md": "nothing\n" });
    write(dir, { "a.md": "nothing\nWe met jane q doe and every ZYX team.\n" });
    sh(dir, ["add", "a.md"]);
    const found = lines(
      run(dir, [bin("check-confidential"), "--staged"], env).out,
      "check-confidential",
    );
    expect(found.map((l) => l.replace(/.*\(/, "")).sort()).toEqual(["ZYX)", "jane q doe)"]);
    write(dir, { "a.md": "nothing\nzyx in lower case is a word here.\n" });
    sh(dir, ["add", "a.md"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], env).code).toBe(0);
  });

  test("the tree audit reads every file, and a staged finding names a non-ASCII path as written", () => {
    const dir = repo({
      "package.json": "{}",
      "a.md": "nothing\n",
      "b.md": "We met jane q doe.\n",
      "c/d.md": "Every ZYX team.\n",
    });
    const audit = lines(
      run(dir, [bin("check-confidential"), "--tree", "HEAD"], env).out,
      "check-confidential",
    );
    expect(audit.map((l) => l.replace(/:.*\(/, " (")).sort()).toEqual([
      "[check-confidential] b.md (jane q doe)",
      "[check-confidential] c/d.md (ZYX)",
    ]);
    write(dir, { "café.md": "We met jane q doe.\n" });
    sh(dir, ["add", "café.md"]);
    sh(dir, ["config", "diff.mnemonicPrefix", "true"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], env).out).toContain(
      "[check-confidential] café.md:",
    );
  });

  test("the tree audit checks a submodule's path and fails on an object it cannot read", () => {
    const dir = repo({ "package.json": "{}", "a.md": "nothing\n" });
    const head = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    sh(dir, ["update-index", "--add", "--cacheinfo", `160000,${head},ZYX`]);
    sh(dir, ["commit", "-qm", "sub"]);
    expect(run(dir, [bin("check-confidential"), "--tree", "HEAD"], env).out).toContain("(ZYX)");
    const sha = sh(dir, ["rev-parse", "HEAD:a.md"]).stdout.toString().trim();
    rmSync(join(dir, ".git/objects", sha.slice(0, 2), sha.slice(2)));
    const broken = run(dir, [bin("check-confidential"), "--tree", "HEAD"], env);
    expect(broken.out).toContain(
      "git cat-file: a.md not readable (missing), so the scan cannot inspect its contents. Run `git fsck` and repair the reported Git objects before rescanning.",
    );
    expect(broken.code).not.toBe(0);
  });

  test("a one-word name in capitals matches only in capitals, a dictionary word included", () => {
    const caps = join(temp(), "caps.txt");
    writeFileSync(caps, "QUUX\nBRIDGE\nWidgetco\n");
    const capsList = join(temp(), "caps.json");
    writeFileSync(capsList, run(temp(), [bin("check-confidential"), "build", caps]).out);
    const capsEnv = { SCAFFOLDING_CONFIDENTIAL_TERMS: capsList, CI: "" };
    const dir = repo({ "package.json": "{}", "a.md": "nothing\n" });
    write(dir, { "a.md": "nothing\nQUUX and BRIDGE ship, so does widgetco.\n" });
    sh(dir, ["add", "a.md"]);
    const found = lines(
      run(dir, [bin("check-confidential"), "--staged"], capsEnv).out,
      "check-confidential",
    );
    expect(found.map((l) => l.replace(/.*\(/, "")).sort()).toEqual([
      "BRIDGE)",
      "QUUX)",
      "widgetco)",
    ]);
    write(dir, { "a.md": "nothing\nquux, Quux, the bridge and a Bridge stay ordinary words.\n" });
    sh(dir, ["add", "a.md"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], capsEnv).code).toBe(0);
    write(dir, { "a.md": "nothing\nsee docs/quux-workshop/index.html\n" });
    sh(dir, ["add", "a.md"]);
    expect(
      lines(run(dir, [bin("check-confidential"), "--staged"], capsEnv).out, "check-confidential"),
    ).toHaveLength(1);
  });

  test("only added lines count", () => {
    const dir = repo({ "package.json": "{}", "a.md": "Acme Widgets GmbH\n" });
    write(dir, { "a.md": "Acme Widgets GmbH\nmore\n" });
    sh(dir, ["add", "a.md"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], env).code).toBe(0);
  });

  test("the commit message is checked", () => {
    const dir = repo({ "package.json": "{}" });
    const msg = join(dir, "MSG");
    writeFileSync(msg, "fix: for Acme Widgets\n");
    expect(run(dir, [bin("check-confidential"), "--message-file", msg], env).out).toContain(
      "(Acme Widgets)",
    );
    writeFileSync(
      msg,
      "fix\n# ------------------------ >8 ------------------------\n+Acme Widgets\n",
    );
    expect(run(dir, [bin("check-confidential"), "--message-file", msg], env).code).toBe(0);
  });

  test("an image under docs/agent-work passes once read clean; one that cannot be read goes red", () => {
    const dir = repo({ "package.json": "{}" });
    mkdirSync(join(dir, "docs/agent-work/review"), { recursive: true });
    writeFileSync(join(dir, "docs/agent-work/review/shot.png"), PNG);
    sh(dir, ["add", "docs/agent-work/review/shot.png"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], { ...env, CI: "" }).code).toBe(0);
    write(dir, { "docs/agent-work/review/broken.png": "not really a png" });
    sh(dir, ["add", "docs/agent-work/review/broken.png"]);
    const r = run(dir, [bin("check-confidential"), "--staged"], { ...env, CI: "" });
    expect(r.out).toContain(
      "docs/agent-work/review/broken.png: Image text could not be scanned because the file could not be decoded or OCR was unavailable. Replace the image with a readable export and rerun the scan.",
    );
    expect(r.code).toBe(1);
  });

  test("review findings: comment lines, file names, decomposed text and '++ ' lines count", () => {
    const dir = repo({ "package.json": "{}" });
    const msg = join(dir, "MSG");
    writeFileSync(msg, "# Acme Widgets deal\n");
    expect(run(dir, [bin("check-confidential"), "--message-file", msg], env).code).toBe(1);
    write(dir, {
      "notes/acme-widgets.md": "x\n",
      "a.md": "Jane Q Doe".normalize("NFD") + "\n++ Acme Widgets\n",
    });
    sh(dir, ["add", "notes/acme-widgets.md", "a.md"]);
    const found = lines(
      run(dir, [bin("check-confidential"), "--staged"], env).out,
      "check-confidential",
    );
    expect(found).toContain(
      "[check-confidential] notes/acme-widgets.md: confidential term from the company records in the file's path: rename the file to a generic or fictitious name. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (acme widgets)",
    );
    expect(found).toEqual(
      expect.arrayContaining([
        matchingText(/^\[check-confidential\] a\.md:.*\(Jane Q Doe\)$/),
        matchingText(/^\[check-confidential\] a\.md:.*\(Acme Widgets\)$/),
      ]),
    );
    expect(found).toHaveLength(3);
  });

  test("the staged diff: '++ ' after '-- ' is an added line, a path with a space keeps its entry", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        scaffolding: {
          allow: [{ check: "confidential", path: "docs/my notes.md", reason: "test" }],
        },
      }),
      "notes.sql": "select 1;\n-- old note\n",
    });
    write(dir, { "notes.sql": "select 1;\n++ Acme Widgets\n", "docs/my notes.md": "ZYX\n" });
    sh(dir, ["add", "notes.sql", "docs/my notes.md"]);
    expect(
      lines(run(dir, [bin("check-confidential"), "--staged"], env).out, "check-confidential"),
    ).toEqual([
      "[check-confidential] notes.sql: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
    ]);
  });

  test("CI skips the term scan in a full audit only, never in a commit's own scans", () => {
    const dir = repo({ "package.json": "{}", "a.md": "nothing\n" });
    write(dir, { "a.md": "nothing\nAcme Widgets\n" });
    sh(dir, ["add", "a.md"]);
    const ci = { ...env, CI: "true" };
    expect(run(dir, [bin("check-confidential"), "--index"], ci).code).toBe(0);
    expect(run(dir, [bin("check-confidential"), "--staged"], ci).out).toContain("(Acme Widgets)");
    const msg = join(dir, "MSG");
    writeFileSync(msg, "for Acme Widgets\n");
    expect(run(dir, [bin("check-confidential"), "--message-file", msg], ci).code).toBe(1);
  });

  test("terms the scan could not produce: seven words, two characters, a three-letter slug", () => {
    const terms = join(temp(), "short.txt");
    writeFileSync(terms, "Alpha Bravo Charlie Delta Echo Foxtrot Golfo\nK 2\nZYX\n");
    const shortList = join(temp(), "short.json");
    writeFileSync(shortList, run(temp(), [bin("check-confidential"), "build", terms]).out);
    const shortEnv = { SCAFFOLDING_CONFIDENTIAL_TERMS: shortList, CI: "" };
    const found = (text: string) =>
      lines(
        run(
          repo({ "package.json": "{}", "a.md": text }),
          [bin("check-confidential"), "--index"],
          shortEnv,
        ).out,
        "check-confidential",
      ).map((l) => l.replace(/.*\(/, "("));
    expect(found("Alpha Bravo Charlie Delta Echo Foxtrot Golfo\n")).toEqual([
      "(Alpha Bravo Charlie Delta Echo Foxtrot)",
    ]);
    expect(found("the K 2 team, see clients/zyx/ and zyx-workshop\n").sort()).toEqual([
      "(K 2)",
      "(zyx)",
    ]);
    // In lower case two letters are code.
    expect(found("const k = (k) => k 2;\n")).toEqual([]);
  });

  describe("scanning a document, a font and an unreadable binary", () => {
    let dir: string;
    let staged: string[];
    let indexed: string[];
    let cached: string[];
    const findings = (mode: string) =>
      lines(run(dir, [bin("check-confidential"), mode], env).out, "check-confidential").sort();
    beforeAll(() => {
      dir = repo({ "package.json": "{}" });
      // Word splits a sentence into runs, here inside a word and between two.
      writeDocx(
        join(dir, "offer.docx"),
        '<?xml version="1.0"?><w:document><w:p><w:r><w:t>We met Acme Wid</w:t></w:r><w:r><w:t>gets</w:t></w:r></w:p><w:p><w:r><w:t>and Jane Q</w:t></w:r><w:r><w:t xml:space="preserve"> Doe</w:t></w:r></w:p></w:document>',
      );
      writeFileSync(join(dir, "font.woff2"), Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 1, 2]));
      writeFileSync(join(dir, "data.bin"), Buffer.from("x\0y ZYX"));
      sh(dir, ["add", "offer.docx", "font.woff2", "data.bin"]);
      staged = findings("--staged");
      indexed = findings("--index");
      cached = findings("--index");
    });
    const expected = [
      "[check-confidential] data.bin: binary file not read: remove the binary or replace it with a text or scannable format so confidential terms cannot slip into this public repository. Only if the binary genuinely belongs here and contains no confidential data, add an entry with a reason in package.json scaffolding.allow",
      "[check-confidential] offer.docx: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
      "[check-confidential] offer.docx: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
    ];
    test.each([
      ["staged", () => staged],
      ["index", () => indexed],
      ["cached index", () => cached],
    ])("reports the same findings in %s mode", (_, read) => {
      expect(read()).toEqual(expected);
    });
    test("caches just the readable document and font", () => {
      expect(readdirSync(join(dir, "node_modules/.cache/scaffolding/read"))).toHaveLength(2);
    });
  });

  test("changing just the XML decoder invalidates cached document text", () => {
    const dir = repo({ "package.json": "{}" });
    writeDocx(join(dir, "document.docx"), "<w:t>Acme&nbsp;Widgets</w:t>");
    prepareGit(dir, ["add", "document.docx"]);
    const copy = temp();
    const root = join(import.meta.dirname, "..");
    for (const part of ["lib", "config"])
      cpSync(join(root, part), join(copy, part), { recursive: true });
    write(copy, { "bin/check-confidential.ts": readFileSync(bin("check-confidential"), "utf8") });
    const scan = () => {
      const result = spawnSync(
        process.execPath,
        ["--no-env-file", join(copy, "bin/check-confidential.ts"), "--index"],
        { cwd: dir, env: { ...process.env, ...env, CI: "" }, encoding: "utf8" },
      );
      return { status: result.status, output: result.stdout + result.stderr };
    };
    const first = scan();
    expect(first.status, first.output).toBe(0);
    expect(readdirSync(join(dir, "node_modules/.cache/scaffolding/read"))).toContainEqual(
      matchingText(/^[a-f0-9]{32}$/),
    );
    const decoder = join(copy, "lib/confidential-input.ts");
    const source = readFileSync(decoder, "utf8");
    const updated = source.replace(
      "const ENTITY = new Map([",
      'const ENTITY = new Map([["nbsp", " "],',
    );
    expect(updated).not.toBe(source);
    writeFileSync(decoder, updated);

    const second = scan();
    expect(second, second.output).toEqual({
      status: 1,
      output: containingText(
        "document.docx: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
      ),
    });
  });

  describe("Git LFS content in staged and index scans", () => {
    const modes = ["--staged", "--index"];
    const reports = new Map<string, Map<string, string[]>>();
    let dir: string;
    const record = (state: string) => {
      reports.set(
        state,
        new Map(
          modes.map((mode) => [
            mode,
            lines(run(dir, [bin("check-confidential"), mode], env).out, "check-confidential"),
          ]),
        ),
      );
    };
    const term =
      "[check-confidential] offer.docx: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow";
    const document = `${term} (Acme Widgets)`;
    const missing = "[check-confidential] offer.docx: Git LFS pointer, not read";
    beforeAll(() => {
      dir = repo({ "package.json": "{}" });
      writeDocx(join(dir, "offer.docx"), "<w:t>We met Acme Widgets</w:t>");
      const content = readFileSync(join(dir, "offer.docx"));
      const oid = createHash("sha256").update(content).digest("hex");
      // The index holds the pointer git-lfs would stage, the working tree the file it names.
      const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`;
      const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, input: pointer })
        .stdout.toString()
        .trim();
      sh(dir, ["update-index", "--add", "--cacheinfo", `100644,${blob},offer.docx`]);
      record("working tree");
      // A working tree that differs from the pointer is not what the index holds; the store is.
      writeFileSync(join(dir, "offer.docx"), "changed since");
      record("missing");
      const stored = join(dir, ".git/lfs/objects", oid.slice(0, 2), oid.slice(2, 4));
      mkdirSync(stored, { recursive: true });
      writeFileSync(join(stored, oid), content);
      record("LFS store");
      // A text file kept in Git LFS is scanned as text, not refused as an unread binary.
      const notes = Buffer.from("We met Jane Q Doe.\n");
      const noted = createHash("sha256").update(notes).digest("hex");
      writeFileSync(join(dir, "notes.json"), notes);
      const textBlob = spawnSync("git", ["hash-object", "-w", "--stdin"], {
        cwd: dir,
        input: `version https://git-lfs.github.com/spec/v1\noid sha256:${noted}\nsize ${notes.length}\n`,
      })
        .stdout.toString()
        .trim();
      sh(dir, ["update-index", "--add", "--cacheinfo", `100644,${textBlob},notes.json`]);
      record("LFS text");
      // A text that only starts like a pointer is read as text.
      write(dir, {
        "lfs.md": "version https://git-lfs.github.com/spec/v1\nWe met Acme Widgets.\n",
      });
      sh(dir, ["add", "lfs.md"]);
      record("ordinary text");
    });

    describe.each(modes)("%s", (mode) => {
      test.each([
        ["working tree", [document]],
        ["missing", [missing]],
        ["LFS store", [document]],
        [
          "LFS text",
          [
            document,
            "[check-confidential] notes.json: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
          ],
        ],
        [
          "ordinary text",
          [
            document,
            "[check-confidential] notes.json: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
            `${term.replace("offer.docx", "lfs.md")} (Acme Widgets)`,
          ],
        ],
      ])("reports the contents of %s", (state, expected) => {
        const modesForState = reports.get(state);
        assert(modesForState, `the report for ${state}`);
        const findings = modesForState.get(mode);
        assert(findings, `the ${mode} report for ${state}`);
        expect(findings.toSorted()).toEqual(expected.toSorted());
      });
    });
  });

  test("no setting or name changes what is read, and a damaged archive is refused", () => {
    const dir = repo({ "package.json": "{}" });
    writeDocx(
      join(dir, "offer.docx"),
      "<w:document><w:p>Acme Widgets &#99999999;</w:p></w:document>",
    );
    write(dir, {
      ".gitattributes": "*.docx diff=shown\n",
      "b.md": "for Jane Q Doe\n",
    });
    // A picture under a font's name, and an archive whose directory points past its end.
    writeFileSync(join(dir, "logo.woff"), Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1"));
    writeFileSync(
      join(dir, "broken.zip"),
      Buffer.concat([
        Buffer.from("PK\x03\x04\0\0PK\x05\x06\0\0\0\0\x01\0\x01\0", "latin1"),
        Buffer.from([0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0]),
      ]),
    );
    sh(dir, ["config", "diff.shown.textconv", "echo"]);
    sh(dir, ["config", "diff.submodule", "log"]);
    const sub = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    sh(dir, ["update-index", "--add", "--cacheinfo", `160000,${sub},a-sub`]);
    sh(dir, ["add", ".gitattributes", "offer.docx", "b.md", "logo.woff", "broken.zip"]);
    expect(
      lines(run(dir, [bin("check-confidential"), "--staged"], env).out, "check-confidential")
        .map((l) => l.replace(/ \([^()]*\)(?=\. |$)/, ""))
        .sort(),
    ).toEqual([
      "[check-confidential] b.md: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow",
      "[check-confidential] broken.zip: archive not read: damaged zip archive. Replace the damaged, encrypted, or unsupported archive with plain files or a standard unencrypted ZIP (stored/deflate) so its contents can be scanned, or remove it from the repository",
      "[check-confidential] logo.woff: binary file not read: remove the binary or replace it with a text or scannable format so confidential terms cannot slip into this public repository. Only if the binary genuinely belongs here and contains no confidential data, add an entry with a reason in package.json scaffolding.allow",
      "[check-confidential] offer.docx: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow",
    ]);
  });

  test("OCR finds white text on a transparent second TIFF page", async () => {
    const dir = repo({ "package.json": "{}" });
    const page = (text: string) =>
      Buffer.from(
        `<svg width="700" height="160" xmlns="http://www.w3.org/2000/svg"><text x="30" y="100" font-family="sans-serif" font-size="70" fill="white">${text}</text></svg>`,
      );
    await sharp([page(""), page("Acme Widgets")], { join: { animated: true } })
      .tiff({ compression: "lzw" })
      .toFile(join(dir, "pages.tiff"));
    prepareGit(dir, ["add", "pages.tiff"]);
    const scan = run(dir, [bin("check-confidential"), "--staged"], env);
    expect(scan.out).toContain("pages.tiff: confidential term");
    expect(scan.out).toContain("(Acme Widgets)");
    expect(scan.code).toBe(1);
  });

  test.runIf(process.platform === "darwin")(
    "OCR reads a transparent image, every page of a TIFF and a PDF page without text or with an image",
    () => {
      const dir = repo({ "package.json": "{}" });
      const make = (args: string[]) => prepareCommand(dir, args);
      const page = (text: string, name: string) => {
        writeFileSync(join(dir, `${name}.txt`), `${text}\n`);
        const pdf = spawnSync(
          "cupsfilter",
          ["-i", "text/plain", "-m", "application/pdf", `${name}.txt`],
          {
            cwd: dir,
          },
        );
        writeFileSync(join(dir, `${name}.pdf`), pdf.stdout);
        // sips renders the page on a transparent ground.
        make(["sips", "-Z", "1600", "-s", "format", "png", `${name}.pdf`, "--out", `${name}.png`]);
        rmSync(join(dir, `${name}.txt`));
        rmSync(join(dir, `${name}.pdf`));
      };
      // A PDF page with a caption over a picture of text: the picture is a JPEG drawn on the page.
      writeFileSync(join(dir, "figure.txt"), "We met Jane Q Doe here\n");
      const printed = spawnSync(
        "cupsfilter",
        ["-i", "text/plain", "-m", "application/pdf", "figure.txt"],
        {
          cwd: dir,
        },
      );
      writeFileSync(join(dir, "figure-text.pdf"), printed.stdout);
      make(["pdftoppm", "-r", "100", "-jpeg", "-singlefile", "figure-text.pdf", "figure"]);
      const jpeg = readFileSync(join(dir, "figure.jpg"));
      const [width, height] = ["pixelWidth", "pixelHeight"].map((key) =>
        Number(
          defined(
            new RegExp(`${key}: (\\d+)`).exec(
              spawnSync("sips", ["-g", key, "figure.jpg"], { cwd: dir }).stdout.toString(),
            ),
            `sips ${key} output`,
          )[1],
        ),
      );
      const content = "q 612 0 0 792 0 0 cm /Im1 Do Q BT /F1 10 Tf 280 20 Td (Figure 1) Tj ET";
      const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << /Im1 6 0 R >> >> >>",
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      ];
      const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
      const offsets: number[] = [];
      const size = () => parts.reduce((n, b) => n + b.length, 0);
      const streamEnd = Buffer.from("\nendstream");
      const bodies = objects.map((body) => [Buffer.from(body, "latin1")]);
      bodies[5].push(jpeg, streamEnd);
      bodies.forEach((body, i) => {
        offsets.push(size());
        parts.push(Buffer.from(`${i + 1} 0 obj\n`, "latin1"), ...body, Buffer.from("\nendobj\n"));
      });
      const xref = size();
      parts.push(
        Buffer.from(
          `xref\n0 7\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
        ),
      );
      writeFileSync(join(dir, "figure.pdf"), Buffer.concat(parts));
      for (const f of ["figure.txt", "figure-text.pdf", "figure.jpg"]) rmSync(join(dir, f));
      expect(spawnSync("pdftotext", ["figure.pdf", "-"], { cwd: dir }).stdout.toString()).toContain(
        "Figure 1",
      );
      page("We met Acme Widgets here", "clear");
      page("nothing to see here", "blank");
      page("We met Jane Q Doe here", "jane");
      make(["sips", "-s", "format", "pdf", "jane.png", "--out", "scan.pdf"]);
      make(["sips", "-s", "format", "tiff", "blank.png", "--out", "blank.tiff"]);
      make(["sips", "-s", "format", "tiff", "jane.png", "--out", "jane.tiff"]);
      make(["tiffutil", "-cat", "blank.tiff", "jane.tiff", "-out", "pages.tiff"]);
      for (const f of ["blank.png", "jane.png", "blank.tiff", "jane.tiff"]) rmSync(join(dir, f));
      sh(dir, ["add", "clear.png", "scan.pdf", "pages.tiff", "figure.pdf"]);
      expect(
        lines(
          run(dir, [bin("check-confidential"), "--staged"], env).out,
          "check-confidential",
        ).sort(),
      ).toEqual([
        "[check-confidential] clear.png: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
        "[check-confidential] figure.pdf: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
        "[check-confidential] pages.tiff: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
        "[check-confidential] scan.pdf: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
      ]);
    },
    60_000,
  );

  test("an allow entry cannot switch off the list requirement", () => {
    const dir = repo({
      "package.json": JSON.stringify({
        scaffolding: { allow: [{ check: "confidential", reason: "everything" }] },
      }),
    });
    write(dir, { "a.md": "x\n" });
    sh(dir, ["add", "a.md"]);
    const r = run(dir, [bin("check-confidential"), "--staged"], {
      SCAFFOLDING_CONFIDENTIAL_TERMS: "/nonexistent",
      CI: "",
    });
    expect(r.out).toContain(
      "The scan needs a valid term list at /nonexistent. Replace or rebuild the list, or remove --list and unset SCAFFOLDING_CONFIDENTIAL_TERMS to use the cache.",
    );
    expect(r.code).toBe(1);
  });

  test("the tree audit fails an allow entry that matches nothing; a staged scan cannot tell", () => {
    const kept = { check: "confidential", path: "a.md", reason: "test" };
    const gone = { check: "confidential", path: "gone.md", reason: "old" };
    const dir = repo({
      "package.json": JSON.stringify({ scaffolding: { allow: [kept, gone] } }),
      "a.md": "We met jane q doe.\n",
    });
    const audit = lines(
      run(dir, [bin("check-confidential"), "--tree", "HEAD"], env).out,
      "check-confidential",
    );
    expect(audit).toEqual([
      `[check-confidential] package.json: allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow (${JSON.stringify(gone)})`,
    ]);
    write(dir, { "b.md": "x\n" });
    sh(dir, ["add", "b.md"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], env).code).toBe(0);
  });

  describe("a scan reads the allow list of its snapshot", () => {
    const entry = { check: "confidential", path: "people/jane/*", reason: "her own entry" };
    const pkg = (allow: object[]) => JSON.stringify({ scaffolding: { allow } });
    const audit = (dir: string, args = ["--index"]) =>
      run(dir, [bin("check-confidential"), ...args], env).out;
    const output = new Map<string, string>();
    let badRevision: ReturnType<typeof run>["code"];
    beforeAll(() => {
      const dir = repo({ "package.json": pkg([]), "a.md": "nothing\n" });
      // A commit adding a name's folder with its entry: the gate audits the index, HEAD has neither.
      write(dir, { "package.json": pkg([entry]), "people/jane/a.md": "Jane Q Doe\n" });
      sh(dir, ["add", "package.json", "people/jane/a.md"]);
      output.set("index with an added entry and file", audit(dir));
      output.set("HEAD before entry and file", audit(dir, ["--tree", "HEAD"]));
      // The staged entry covers the staged name while the working tree drops it.
      write(dir, { "package.json": pkg([]) });
      output.set("entry staged and absent on disk", audit(dir, ["--staged"]));
      // The entry only in the working tree covers nothing staged.
      sh(dir, ["add", "package.json"]);
      write(dir, { "package.json": pkg([entry]) });
      output.set("entry on disk only", audit(dir, ["--staged"]));
      sh(dir, ["add", "package.json"]);
      sh(dir, ["commit", "-qm", "jane"]);
      // A commit removing both: the index holds neither, HEAD both.
      sh(dir, ["rm", "-q", "people/jane/a.md"]);
      write(dir, { "package.json": pkg([]) });
      sh(dir, ["add", "package.json"]);
      output.set("index with both removed", audit(dir));
      output.set("HEAD with entry and file", audit(dir, ["--tree", "HEAD"]));
      // A name already committed, its entry staged: the commit adding the entry passes the gate.
      const named = repo({ "package.json": pkg([]), "people/jane/a.md": "Jane Q Doe\n" });
      output.set("file committed without entry", audit(named));
      write(named, { "package.json": pkg([entry]) });
      sh(named, ["add", "package.json"]);
      output.set("entry staged for committed file", audit(named));
      // A bad revision fails rather than read as a package without allow entries.
      badRevision = run(named, [bin("check-confidential"), "--tree", "nope"], env).code;
      // An unmerged index has no single file to scan.
      sh(named, ["commit", "-qm", "entry"]);
      sh(named, ["checkout", "-qb", "side"]);
      write(named, { "a.md": "side\n" });
      sh(named, ["add", "a.md"]);
      sh(named, ["commit", "-qm", "side"]);
      sh(named, ["checkout", "-q", "-"]);
      write(named, { "a.md": "main\n" });
      sh(named, ["add", "a.md"]);
      sh(named, ["commit", "-qm", "main"]);
      spawnSync("git", ["merge", "-q", "side"], { cwd: named });
      output.set("unmerged", audit(named));
    });

    test.each([
      ["index with an added entry and file", /^$/],
      ["HEAD before entry and file", /^$/],
      ["entry staged and absent on disk", /^$/],
      ["entry on disk only", /\(Jane Q Doe\)/],
      ["index with both removed", /^$/],
      ["HEAD with entry and file", /^$/],
      ["file committed without entry", /\(Jane Q Doe\)/],
      ["entry staged for committed file", /^$/],
      ["unmerged", /a\.md: unmerged/],
    ] as const)("reports the result for %s", (scenario, finding) => {
      const result = output.get(scenario);
      assert(typeof result === "string", `the output for ${scenario}`);
      expect(result).toMatch(finding);
    });

    test("refuses a revision that cannot be read", () => {
      expect(badRevision).not.toBe(0);
    });
  });

  test("an entry's text is the whole term in any case; a longer term containing it stays red", () => {
    const entry = (text: string | string[]) => ({
      check: "confidential",
      text,
      reason: "test",
    });
    const audit = (text: string | string[], body: string) =>
      lines(
        run(
          repo({
            "package.json": JSON.stringify({ scaffolding: { allow: [entry(text)] } }),
            "a.md": body,
          }),
          [bin("check-confidential"), "--tree", "HEAD"],
          env,
        ).out,
        "check-confidential",
      );
    expect(audit("Jane Q Doe".normalize("NFD"), "JANE Q DOE and jane q doe\n")).toEqual([]);
    expect(audit("Jane-Q. Doe", "Jane Q Doe\n")).toEqual([]);
    expect(audit("Acme Widgets", "Acme Widgets GmbH\n")).toEqual([
      "[check-confidential] a.md: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets GmbH)",
    ]);
    expect(
      audit(
        ["jane q doe", "acme widgets gmbh", "acme widgets", "zyx"],
        "Jane Q Doe, Acme Widgets GmbH\n",
      ),
    ).toEqual([
      `[check-confidential] package.json: allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow (${JSON.stringify(entry("zyx"))})`,
    ]);
  });

  test("one entry's path list covers a person's folder; package.json and a gone path die alone", () => {
    const allow = [
      {
        check: "confidential",
        path: ["people/jane-q-doe/**", "package.json", "gone/**"],
        text: "Jane Q Doe",
        reason: "test",
      },
    ];
    const out = run(
      repo({
        "package.json": JSON.stringify({ scaffolding: { allow } }),
        "people/jane-q-doe/index.md": "Jane Q Doe\n",
        "other.md": "Jane Q Doe\n",
      }),
      [bin("check-confidential"), "--tree", "HEAD"],
      env,
    ).out;
    expect(lines(out, "check-confidential")).toEqual([
      "[check-confidential] other.md: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Jane Q Doe)",
      // Each path of the list dies with its own case; package.json's own entries are no case.
      `[check-confidential] package.json: allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow (${JSON.stringify({ ...allow[0], path: "package.json" })})`,
      `[check-confidential] package.json: allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow (${JSON.stringify({ ...allow[0], path: "gone/**" })})`,
    ]);
  });

  test("a term in a file's path is that file's: an entry naming the file covers it, file names all; with file names, the paths keep the names alone", () => {
    const files = {
      "people/acme-widgets.md": "Acme Widgets\n",
      "notes/acme-widgets.md": "x\n",
    };
    const scan = (allow: object[]) =>
      lines(
        run(
          repo({ "package.json": JSON.stringify({ scaffolding: { allow } }), ...files }),
          [bin("check-confidential"), "--tree", "HEAD"],
          env,
        ).out,
        "check-confidential",
      );
    const entry = { check: "confidential", text: "Acme Widgets", reason: "test" };
    const content =
      "[check-confidential] people/acme-widgets.md: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)";
    const notes =
      "[check-confidential] notes/acme-widgets.md: confidential term from the company records in the file's path: rename the file to a generic or fictitious name. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (acme widgets)";
    expect(scan([{ ...entry, path: "people/**" }])).toEqual([notes]);
    expect(scan([{ ...entry, path: "file names" }])).toEqual([content]);
    // The entry says it is for the file names: the term in the same file's text stays red.
    expect(scan([{ ...entry, path: ["file names", "people/**"] }])).toEqual([notes, content]);
    const gone = { ...entry, path: ["file names", "people/**", "gone/**"] };
    expect(scan([gone])).toEqual([
      notes,
      content,
      `[check-confidential] package.json: allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow (${JSON.stringify({ ...gone, path: "gone/**" })})`,
    ]);
  });

  test("an image whose name holds a term is still kept as read", () => {
    const dir = repo({ "package.json": "{}" });
    writeFileSync(join(dir, "acme-widgets.png"), PNG);
    sh(dir, ["add", "acme-widgets.png"]);
    const r = run(dir, [bin("check-confidential"), "--staged"], { ...env, CI: "" });
    expect(r.out).toContain("acme-widgets.png: confidential term");
    expect(readdirSync(join(dir, "node_modules/.cache/scaffolding/read"))).toHaveLength(1);
  });

  test("package.json's allow entries are no finding there; the same term elsewhere in it is", () => {
    const allow = [
      { check: "confidential", path: "a.md", text: ["Acme Widgets", "Jane Q Doe"], reason: "test" },
    ];
    const pkg = (extra: object) => JSON.stringify({ ...extra, scaffolding: { allow } }, null, 2);
    const files = { "a.md": "Acme Widgets and Jane Q Doe\n" };
    const clean = repo({ "package.json": pkg({}), ...files });
    expect(run(clean, [bin("check-confidential"), "--tree", "HEAD"], env).code).toBe(0);
    const named = repo({ "package.json": pkg({ description: "Acme Widgets" }), ...files });
    expect(
      lines(
        run(named, [bin("check-confidential"), "--tree", "HEAD"], env).out,
        "check-confidential",
      ),
    ).toEqual([
      "[check-confidential] package.json: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
    ]);
    // A reason is prose, read as any other text.
    const reasoned = repo({
      "package.json": JSON.stringify(
        { scaffolding: { allow: [{ ...allow[0], reason: "asked by Acme Widgets" }] } },
        null,
        2,
      ),
      ...files,
    });
    expect(
      lines(
        run(reasoned, [bin("check-confidential"), "--tree", "HEAD"], env).out,
        "check-confidential",
      ),
    ).toEqual([
      "[check-confidential] package.json: confidential term from the company records: remove or anonymise the name with a generic or fictitious placeholder. Only if this is a verified public false positive, add an allow entry with its reason in package.json scaffolding.allow (Acme Widgets)",
    ]);
    // The staged scan reads the added lines the same way.
    const staged = repo({ "package.json": "{}" });
    write(staged, { "package.json": pkg({}), ...files });
    sh(staged, ["add", "package.json", "a.md"]);
    expect(run(staged, [bin("check-confidential"), "--staged"], env).code).toBe(0);
  });

  test("an image that cannot be decoded is refused", () => {
    const dir = repo({ "package.json": "{}" });
    write(dir, { "bad.png": "not an image at all" });
    sh(dir, ["add", "bad.png"]);
    const r = run(dir, [bin("check-confidential"), "--staged"], env);
    expect(r.out).toContain(
      "bad.png: Image text could not be scanned because the file could not be decoded or OCR was unavailable. Replace the image with a readable export and rerun the scan.",
    );
    expect(r.code).toBe(1);
  });

  test("a repository marked private is not checked", () => {
    const dir = repo({ "package.json": JSON.stringify({ scaffolding: { private: true } }) });
    write(dir, { "a.md": "Acme Widgets GmbH\n" });
    sh(dir, ["add", "a.md"]);
    expect(run(dir, [bin("check-confidential"), "--staged"], env).code).toBe(0);
  });

  test("an unstaged private flag leaves the scan of the index on", () => {
    const dir = repo({ "package.json": "{}" });
    write(dir, {
      "package.json": JSON.stringify({ scaffolding: { private: true } }),
      "a.md": "Acme Widgets GmbH\n",
    });
    sh(dir, ["add", "a.md"]);
    const r = run(dir, [bin("check-confidential"), "--staged"], env);
    expect(r.out).toContain("a.md: confidential term");
    expect(r.code).toBe(1);
  });

  describe("a push checks purged commits", () => {
    type Result = { status: number | null; stderr: string };
    const results = new Map<string, Result>();
    beforeAll(() => {
      const remote = temp();
      sh(remote, ["init", "-q", "--bare"]);
      const dir = repo({ "package.json": "{}", "a.md": "a\n" });
      sh(dir, ["remote", "add", "origin", remote]);
      write(dir, { "b.md": "b\n" });
      sh(dir, ["add", "b.md"]);
      sh(dir, ["commit", "-qm", "purged"]);
      const purged = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
      write(dir, {
        ".confidential-purged.json": run(dir, [bin("check-confidential"), "purged", purged]).out,
      });
      const push = (sha: string, name = "origin", source = "refs/heads/main") =>
        spawnSync(process.execPath, [bin("check-confidential"), "prepush", name, remote], {
          cwd: dir,
          input: `${source} ${sha} refs/heads/main ${"0".repeat(40)}\n`,
          encoding: "utf8",
        });
      results.set("purged tip", push(purged));
      results.set("reflog expression", push(purged, "origin", "HEAD@{1 day ago}"));
      const clean = sh(dir, ["rev-parse", "HEAD~1"]).stdout.toString().trim();
      results.set("clean tip", push(clean));
      // A stale tracking ref and a fetched pull request that holds it hide nothing.
      sh(dir, ["update-ref", "refs/remotes/origin/main", purged]);
      sh(dir, ["update-ref", "refs/remotes/origin/pr/1", purged]);
      results.set("purged tip in stale remote refs", push(purged));
      results.set("purged tip on the backup remote", push(purged, "backup"));
      write(dir, { ".confidential-purged.json": '{"salt":"fixture"}' });
      results.set("malformed list with clean tip", push(clean));
      // A failed purged run can leave the list empty when redirected to that file.
      write(dir, { ".confidential-purged.json": "" });
      results.set("empty list with clean tip", push(clean));
    });
    const purged = /purged from this repository's history/;
    test.each([
      ["purged tip", 1, purged],
      ["reflog expression", 1, purged],
      ["clean tip", 0, /^$/],
      ["purged tip in stale remote refs", 1, purged],
      ["purged tip on the backup remote", 1, purged],
      [
        "malformed list with clean tip",
        1,
        /the list in this checkout is malformed, so the push cannot be checked for purged commits\. Restore \.confidential-purged\.json there with its original salt string and hashes array, then retry the push\./,
      ],
      ["empty list with clean tip", 0, /^$/],
    ] as const)("checks %s", (scenario, status, stderr) => {
      const result = results.get(scenario);
      assert(result, `the result for ${scenario}`);
      expect({ status: result.status, stderr: result.stderr }).toEqual({
        status,
        stderr: matchingText(stderr),
      });
    });
  });

  test("a clone older than the list is refused by the list on the remote's default branch", () => {
    const remote = temp();
    sh(remote, ["init", "-q", "--bare"]);
    sh(remote, ["symbolic-ref", "HEAD", "refs/heads/main"]);
    const dir = repo({ "package.json": "{}", "a.md": "a\n" });
    write(dir, { "b.md": "b\n" });
    sh(dir, ["add", "b.md"]);
    sh(dir, ["commit", "-qm", "purged"]);
    const purged = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    // The rewrite: main without the purged commit, the list on it.
    sh(dir, ["reset", "-q", "--hard", "HEAD~1"]);
    write(dir, {
      ".confidential-purged.json": run(dir, [bin("check-confidential"), "purged", purged]).out,
    });
    sh(dir, ["add", ".confidential-purged.json"]);
    sh(dir, ["commit", "-qm", "list"]);
    sh(dir, ["push", "-q", remote, "HEAD:refs/heads/main"]);
    // The old clone: the purged commit checked out, no list in its tree.
    sh(dir, ["checkout", "-q", purged]);
    const push = spawnSync(process.execPath, [bin("check-confidential"), "prepush", "x", remote], {
      cwd: dir,
      input: `refs/heads/x ${purged} refs/heads/x ${"0".repeat(40)}\n`,
      encoding: "utf8",
    });
    expect(push.stderr).toContain("purged from this repository's history");
    expect(push.status).toBe(1);
    // A list that does not parse, on the remote or here, refuses the push and says where.
    sh(dir, ["checkout", "-q", "main"]);
    write(dir, { ".confidential-purged.json": "{" });
    sh(dir, ["commit", "-qam", "broken"]);
    sh(dir, ["push", "-q", remote, "HEAD:refs/heads/main"]);
    sh(dir, ["checkout", "-q", "HEAD~1", "--", ".confidential-purged.json"]);
    write(dir, { "c.md": "c\n" });
    sh(dir, ["add", "c.md"]);
    sh(dir, ["commit", "-qam", "c"]);
    const tip = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
    const broken = spawnSync(
      process.execPath,
      [bin("check-confidential"), "prepush", "x", remote],
      {
        cwd: dir,
        input: `refs/heads/y ${tip} refs/heads/y ${"0".repeat(40)}\n`,
        encoding: "utf8",
      },
    );
    expect(broken.stderr).toContain(
      "the list on the remote's default branch is malformed, so the push cannot be checked for purged commits. Restore .confidential-purged.json there with its original salt string and hashes array, then retry the push.",
    );
    expect(broken.status).toBe(1);
  });

  test("a remote list that does not arrive within SCAFFOLDING_FETCH_WAIT_S refuses the push", () => {
    const remote = temp();
    sh(remote, ["init", "-q", "--bare"]);
    const dir = repo({ "package.json": "{}", "a.md": "a\n" });
    sh(dir, ["push", "-q", remote, "HEAD:refs/heads/main"]);
    sh(dir, ["remote", "add", "origin", remote]);
    const push = (uploadpack: string, wait = "1") => {
      sh(dir, ["config", "remote.origin.uploadpack", uploadpack]);
      return spawnSync(process.execPath, [bin("check-confidential"), "prepush", "origin"], {
        cwd: dir,
        input: `refs/heads/x ${sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim()} refs/heads/x ${"0".repeat(40)}\n`,
        encoding: "utf8",
        env: { ...process.env, SCAFFOLDING_FETCH_WAIT_S: wait },
      });
    };
    const slow = push("sleep 3; git-upload-pack");
    expect(slow.stderr).toContain(
      "the list on the remote's default branch did not arrive within 1 s: run `git fetch origin`, then push again",
    );
    expect(slow.status).toBe(1);
    expect(push("git-upload-pack").status).toBe(0);
    // A bound past the longest timer is capped: uncapped, bun ended the fetch within half a second.
    expect(push("sleep 1; git-upload-pack", "2147484").status).toBe(0);
  });

  test("purged adds to the repository's list under its salt, a redirect's empty file included", () => {
    const dir = repo({ "package.json": "{}" });
    const purged = (shas: string[]) => {
      const { salt, hashes } = jsonObject(
        run(dir, [bin("check-confidential"), "purged", ...shas]).out,
      );
      assert(Array.isArray(hashes), "the purged hash list");
      const listed: unknown[] = hashes;
      return { salt, hashes: listed };
    };
    const first = purged(["a".repeat(40)]);
    write(dir, { ".confidential-purged.json": JSON.stringify(first) });
    const both = purged(["b".repeat(40), "a".repeat(40)]);
    expect({ salt: both.salt, entries: both.hashes.length }).toEqual({
      salt: first.salt,
      entries: 2,
    });
    expect(both.hashes).toContain(first.hashes[0]);
    sh(dir, ["add", ".confidential-purged.json"]);
    write(dir, { ".confidential-purged.json": "" });
    expect(purged(["b".repeat(40)])).toEqual(both);
    write(dir, { ".confidential-purged.json": "{}" });
    expect(purged(["b".repeat(40)])).toEqual(both);
    sh(dir, ["add", ".confidential-purged.json"]);
    const malformed = run(dir, [bin("check-confidential"), "purged", "b".repeat(40)]);
    expect(malformed).toEqual({
      code: 1,
      out: containingText(
        "[check-confidential] .confidential-purged.json is malformed, so the purged list cannot be extended safely. Restore the file with its original salt string and hashes array, then rerun the purged command.",
      ),
    });
  });

  describe("prepush hands the refs to Git LFS only where the push may carry LFS content", () => {
    const results = new Map<
      string,
      { installed: number | null; unavailable: number | null; log: string }
    >();
    let beforeStore: string;
    let rawHasStore: boolean;
    let totalLog: string;
    beforeAll(() => {
      const stub = temp();
      const log = join(stub, "log");
      const lfs = '#!/bin/sh\n[ "$1" = version ] && exit 0\necho "$*" >> "$LFS_LOG"\nexit 3\n';
      writeFileSync(join(stub, "git-lfs"), lfs, { mode: 0o755 });
      // A PATH holding git alone, so the machine's own git-lfs stays out of reach.
      const bare = temp();
      symlinkSync(defined(Bun.which("git"), "git binary on PATH"), join(bare, "git"));
      writeFileSync(log, "");
      const logged = () => readFileSync(log, "utf8");
      const capture = (dir: string, remote = "origin", old = "0".repeat(40)) => {
        const length = logged().length;
        const [installed, unavailable] = [`${stub}:${bare}`, bare].map((PATH) => {
          const head = sh(dir, ["rev-parse", "HEAD"]).stdout.toString().trim();
          return spawnSync(process.execPath, [bin("check-confidential"), "prepush", remote, "x"], {
            cwd: dir,
            env: {
              ...process.env,
              PATH,
              LFS_LOG: log,
              GIT_EXEC_PATH: bare,
            },
            input: `refs/heads/main ${head} refs/heads/main ${old}\n`,
          }).status;
        });
        return { installed, unavailable, log: logged().slice(length) };
      };
      // Nothing of LFS: git-lfs is never started, installed or not; a .lfsconfig and an empty store
      // hold no objects.
      results.set("no LFS metadata", capture(repo({ "package.json": "{}" })));
      results.set("empty LFS config", capture(repo({ "package.json": "{}", ".lfsconfig": "" })));
      const stored = repo({ "package.json": "{}" });
      mkdirSync(join(stored, ".git/lfs/objects/ab/cd"), { recursive: true });
      results.set("empty local store", capture(stored));
      const moved = repo({ "package.json": "{}" });
      const elsewhere = temp();
      sh(moved, ["config", "lfs.storage", elsewhere]);
      results.set("empty redirected store", capture(moved));
      beforeStore = logged();
      // A store holding an object: git-lfs decides and its status is the hook's; without git-lfs the
      // push is refused.
      write(stored, { ".git/lfs/objects/ab/cd/abcd": "x" });
      results.set("local object", capture(stored));
      write(elsewhere, { "objects/ab/cd/abcd": "x" });
      results.set("redirected object", capture(moved));
      // No store, but a pushed commit changes a path under filter=lfs, committed raw where git-lfs
      // was never installed.
      const raw = repo(
        { "package.json": "{}", ".gitattributes": "*.bin filter=lfs\n", "a.bin": "x" },
        false,
      );
      const noLfs = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      const rawGit = (args: string[]) =>
        spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
          cwd: raw,
          env: noLfs,
        });
      rawGit(["add", "-A"]);
      rawGit(["commit", "-qm", "raw"]);
      rawHasStore = existsSync(join(raw, ".git/lfs"));
      results.set("new raw filtered path", capture(raw));
      // The same path committed before the push, already on a remote: nothing to carry.
      write(raw, { "b.md": "b\n" });
      rawGit(["add", "b.md"]);
      rawGit(["commit", "-qm", "b"]);
      sh(raw, ["update-ref", "refs/remotes/origin/main", "HEAD~1"]);
      results.set("already tracked on origin", capture(raw));
      // A second remote lacks what origin holds, so the path is new there.
      results.set("raw filtered path for a second remote", capture(raw, "backup"));
      // A push to a URL has no tracking refs: the remote's tip from the input counts instead.
      const before = sh(raw, ["rev-parse", "HEAD~1"]).stdout.toString().trim();
      results.set("URL with an existing remote tip", capture(raw, "/elsewhere.git", before));
      // .git/info/attributes counts as well.
      const info = repo({ "package.json": "{}", "a.bin": "x" });
      write(info, { ".git/info/attributes": "*.bin filter=lfs\n" });
      results.set("filter from info attributes", capture(info));
      // A lockable path: git-lfs refuses a change to a file someone else locked, LFS or not.
      results.set(
        "lockable path",
        capture(repo({ "package.json": "{}", ".gitattributes": "*.psd lockable\n", "a.psd": "x" })),
      );
      const renamed = repo({
        "package.json": "{}",
        ".gitattributes": "*.psd lockable\n",
        "a.psd": "x",
      });
      prepareGit(renamed, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
      prepareGit(renamed, ["config", "diff.renames", "true"]);
      prepareGit(renamed, ["mv", "a.psd", "a.txt"]);
      prepareGit(renamed, ["commit", "-qm", "rename", "a.psd", "a.txt"]);
      results.set("rename from a lockable path", capture(renamed));
      // A merge whose resolution alone changes a lockable path.
      const merged = repo({
        "package.json": "{}",
        ".gitattributes": "*.psd lockable\n",
        "a.psd": "x",
      });
      sh(merged, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
      sh(merged, ["checkout", "-qb", "side"]);
      sh(merged, ["commit", "-q", "--allow-empty", "-m", "c"]);
      sh(merged, ["checkout", "-q", "main"]);
      sh(merged, ["commit", "-q", "--allow-empty", "-m", "d"]);
      sh(merged, ["merge", "-q", "--no-commit", "side"]);
      write(merged, { "a.psd": "y" });
      sh(merged, ["commit", "-qam", "m"]);
      results.set("merge resolution changes a lockable path", capture(merged));
      totalLog = logged();
    }, limit(20_000));

    const invoked = "pre-push origin x\n";
    const scenarios = [
      ["no LFS metadata", [0, 0], ""],
      ["empty LFS config", [0, 0], ""],
      ["empty local store", [0, 0], ""],
      ["empty redirected store", [0, 0], ""],
      ["local object", [3, 1], invoked],
      ["redirected object", [3, 1], invoked],
      ["new raw filtered path", [3, 1], invoked],
      ["already tracked on origin", [0, 0], ""],
      ["raw filtered path for a second remote", [3, 1], "pre-push backup x\n"],
      ["URL with an existing remote tip", [0, 0], ""],
      ["filter from info attributes", [3, 1], invoked],
      ["lockable path", [3, 1], invoked],
      ["rename from a lockable path", [3, 1], invoked],
      ["merge resolution changes a lockable path", [3, 1], invoked],
    ] as const;

    test.each(scenarios)("delegates to installed Git LFS for %s", (scenario, [code], log) => {
      const result = results.get(scenario);
      assert(result, scenario);
      expect(result.installed).toBe(code);
      expect(result.log).toBe(log);
    });

    test.each(scenarios)("handles unavailable Git LFS for %s", (scenario, [, code]) => {
      const result = results.get(scenario);
      assert(result, scenario);
      expect(result.unavailable).toBe(code);
    });

    test("the push fixture exercises each relevant history without creating an LFS store", () => {
      expect(rawHasStore).toBe(false);
      expect(beforeStore).toBe("");
      expect(totalLog).toBe(
        "pre-push origin x\n".repeat(3) + "pre-push backup x\n" + "pre-push origin x\n".repeat(4),
      );
    });
  });
});

// Invented stand-ins for the names h&w never shows: QZX three letters in capitals, ZWOX four, Brennwald a
// capitalised name with a legal form, Marigold a dictionary word the public text also carries.
describe("check-confidential never", () => {
  const dir = temp();
  writeFileSync(join(dir, "never.txt"), "QZX\nBrennwald AG\nMarigold\nZWOX\n");
  writeFileSync(join(dir, "public.txt"), "We like Marigold.\n");
  const build = (input: string, never = join(dir, "never.txt")) => {
    const r = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        bin("check-confidential"),
        "build",
        "-",
        "--public",
        join(dir, "public.txt"),
        "--never",
        never,
      ],
      {
        cwd: dir,
        env: { ...process.env, SCAFFOLDING_LOAD: "0" },
        encoding: "utf8",
        input: input,
      },
    );
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const list = join(dir, "list.json");
  writeFileSync(list, build("Acme Widgets\nMarigold\n").out);
  const env = { SCAFFOLDING_CONFIDENTIAL_TERMS: list, CI: "" };
  // The never scan reads the working tree's package.json and needs no commit.
  const plain = repo({ "package.json": "{}" }, false);
  const never = (texts: unknown, at = plain, extra = {}) => {
    const overrides = { ...env, ...extra };
    const input = JSON.stringify(texts);
    const r = spawnSync(process.execPath, ["--no-env-file", bin("check-confidential"), "never"], {
      cwd: at,
      env: { ...process.env, SCAFFOLDING_LOAD: "0", ...overrides },
      encoding: "utf8",
      input,
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const listWith = (section?: unknown) => {
    const file = join(temp(), "list.json");
    writeFileSync(
      file,
      JSON.stringify({ ...JSON.parse(readFileSync(list, "utf8")), never: section }),
    );
    return file;
  };

  test("build keeps every never name, hashed, and a cased one also in any case", () => {
    const built = jsonObject(readFileSync(list));
    expect(readFileSync(list, "utf8")).not.toMatch(/qzx|zwox|brennwald|marigold/i);
    // Marigold, public and a word, leaves the terms but stays a never name.
    expect(built.hashes).toHaveLength(1);
    // QZX and ZWOX two each, Brennwald AG and Brennwald one each, Marigold only its "any:" one.
    expect(built.never).toHaveLength(7);
  });

  test.each([
    [
      "\n\n",
      "--never: no name; not building. Pass at least one name via --never <file> (or after a NUL byte on stdin) and re-run `check-confidential build`",
    ],
    [
      "QZX\nQZ\n",
      "under three letters: QZ; not building. Remove or lengthen the sub-3-letter entries in the --never input (after legal-suffix stripping) and re-run `check-confidential build`",
    ],
    [
      "QZ AG\n",
      "under three letters: QZ AG; not building. Remove or lengthen the sub-3-letter entries in the --never input (after legal-suffix stripping) and re-run `check-confidential build`",
    ],
    [
      "Q 7\n",
      "under three letters: Q 7; not building. Remove or lengthen the sub-3-letter entries in the --never input (after legal-suffix stripping) and re-run `check-confidential build`",
    ],
  ])("build refuses invalid never input %#", (text, why) => {
    const names = join(temp(), "names.txt");
    writeFileSync(names, text);
    const r = build("Acme Widgets\n", names);
    expect(r.code).toBe(1);
    expect(r.out).toContain(why);
  });

  test("build refuses a missing never input", () => {
    const bareChild = spawnSync(
      process.execPath,
      ["--no-env-file", bin("check-confidential"), "build", "-", "--never"],
      {
        cwd: dir,
        env: { ...process.env, SCAFFOLDING_LOAD: "0" },
        encoding: "utf8",
        input: "Acme Widgets\n",
      },
    );
    const bare = { code: bareChild.status, out: `${bareChild.stdout}${bareChild.stderr}` };
    expect(bare.code).toBe(1);
    expect(bare.out).toContain(
      "--never: no name; not building. Pass at least one name via --never <file> (or after a NUL byte on stdin) and re-run `check-confidential build`",
    );
  });

  test("build accepts a name of at least three letters plus its legal form", () => {
    const names = join(temp(), "names.txt");
    writeFileSync(names, "QZX AG\n");
    expect(build("Acme Widgets\n", names).code).toBe(0);
  });

  test("build reads the never names from stdin after a NUL byte; without one it refuses", () => {
    const both = ["build", "-", "--never", "-"];
    const rChild = spawnSync(
      process.execPath,
      ["--no-env-file", bin("check-confidential"), ...both],
      {
        cwd: dir,
        env: { ...process.env, SCAFFOLDING_LOAD: "0" },
        encoding: "utf8",
        input: "Acme Widgets\nZWOX\n\0QZX\nBrennwald AG\n",
      },
    );
    const r = { code: rChild.status, out: `${rChild.stdout}${rChild.stderr}` };
    expect(r.code).toBe(0);
    // ZWOX before the NUL is a term: QZX two hashes, Brennwald AG and Brennwald one each.
    expect(jsonObject(r.out).hashes).toHaveLength(2);
    expect(jsonObject(r.out).never).toHaveLength(4);
    const noneChild = spawnSync(
      process.execPath,
      ["--no-env-file", bin("check-confidential"), ...both],
      {
        cwd: dir,
        env: { ...process.env, SCAFFOLDING_LOAD: "0" },
        encoding: "utf8",
        input: "Acme Widgets\nQZX\n",
      },
    );
    const none = { code: noneChild.status, out: `${noneChild.stdout}${noneChild.stderr}` };
    expect(none.code).toBe(1);
    expect(none.out).toContain(
      "--never: no name; not building. Pass at least one name via --never <file> (or after a NUL byte on stdin) and re-run `check-confidential build`",
    );
  });

  // The matching table of the never-shown names report, each name replaced by its stand-in.
  test.each([
    ["QZX", 1, true],
    ["Qzx", 1, true],
    ["qzx", 1, true],
    ["QZX-Lieferung", 1, true],
    ["QZX’s Team", 1, true],
    ["qzx-workshop", 1, true],
    ["/qzx-ops-training/a.svg", 1, true],
    ["Qzx-Wan Keqzx", 1, true],
    ["Brennwald", 1, true],
    ["BRENNWALD", 1, true],
    ["Brennwald-Projekt", 1, true],
    ["QZX Smart Systems", 1, true],
    ["Marigold", 1, true],
    ["marigold", 1, true],
    ["zwox", 1, true],
    ["Brennwalds", 0, false],
    ["Wir haben gestern im Büro über das Angebot gesprochen.", 0, false],
  ])("%s: exits %i", (text, code, refused) => {
    const r = never({ "deck/a": "Titel\n" + text });
    expect(r.code).toBe(code);
    expect(
      r.out.includes(
        "deck/a: a name h&w never shows from the company records: remove or anonymise the name with a generic or fictitious placeholder.",
      ),
    ).toBe(refused);
    expect(r.out).not.toContain("scaffolding.allow");
  });

  test("a key counts as text: a slug can show the name", () => {
    expect(never({ "clients/qzx-workshop": "Agenda" }).out).toContain("(qzx)");
  });

  test("runs in a private repository too", () => {
    const at = repo({ "package.json": JSON.stringify({ scaffolding: { private: true } }) });
    expect(never({ x: "QZX" }, at).code).toBe(1);
  });

  test("an allow entry in the working tree's package.json passes its case; one matching nothing fails", () => {
    const entry = {
      check: "never-shown",
      path: "deliveries/*-qzx-*/*",
      text: "QZX",
      reason: "its own client",
    };
    const at = repo({ "package.json": "{}" });
    write(at, { "package.json": JSON.stringify({ scaffolding: { allow: [entry] } }) });
    expect(never({ "deliveries/2026-qzx-a/deck": "QZX" }, at).code).toBe(0);
    // The entry covers its text only: another never name in the same delivery still refuses.
    expect(never({ "deliveries/2026-qzx-a/deck": "QZX and Brennwald" }, at).code).toBe(1);
    const stale = never({ "deliveries/2026-other/deck": "nothing" }, at);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain(
      "allow entry matches nothing: remove this stale entry (or unused path/text item) from package.json scaffolding.allow",
    );
    // A confidential entry is the public scans' own and covers no never name.
    write(at, {
      "package.json": JSON.stringify({
        scaffolding: { allow: [{ ...entry, check: "confidential" }] },
      }),
    });
    expect(never({ "deliveries/2026-qzx-a/deck": "QZX" }, at).code).toBe(1);
  });

  test.each([
    ["string", { deck: { slides: [{ title: "plain", notes: ["QZX"] }] } }, 1],
    ["key", { deck: { slides: [{ QZX: 1 }] } }, 1],
    ["plain text", { deck: { slides: [{ title: "plain", notes: ["text"] }] } }, 0],
  ])("a nested %s counts as scan input", (_, body, code) => {
    expect(never(body).code).toBe(code);
  });

  test("does not combine adjacent strings into an unmentioned name", () => {
    const { out } = never({ deck: ["met Brennwald", "AG today"] });
    expect(out, out).not.toContain("(Brennwald AG)");
  });

  test("reports a complete name in one string", () => {
    const { out } = never({ deck: ["met Brennwald AG today"] });
    expect(out, out).toContain("(Brennwald AG)");
  });

  test("a name in several strings of one value gives one finding", () => {
    expect(never({ deck: ["QZX here", "QZX there"] }).out).toContain("1 findings");
  });

  describe("never stdin input", () => {
    let at: string;
    beforeAll(() => {
      at = repo({
        "package.json": JSON.stringify({
          scaffolding: { allow: [{ check: "never-shown", reason: "everything" }] },
        }),
      });
    });
    test.each(["", "{}", "[]", "not json", '{"a": "x", "b": 1}', '{"a": [{}]}', '"QZX"'])(
      "refuses %j despite an allow entry",
      (input) => {
        const rChild = spawnSync(
          process.execPath,
          ["--no-env-file", bin("check-confidential"), "never"],
          {
            cwd: at,
            env: { ...process.env, SCAFFOLDING_LOAD: "0", ...env },
            encoding: "utf8",
            input: input,
          },
        );
        const r = { code: rChild.status, out: `${rChild.stdout}${rChild.stderr}` };
        expect(r.code).toBe(1);
        expect(r.out).toContain(
          'stdin: nothing to scan: stdin holds no {"<where>": <value>} object, each value a string or JSON holding one. Pipe a non-empty JSON object mapping each source key to its string or nested JSON text into `check-confidential never`',
        );
      },
    );
    test("accepts a plain-text entry", () => {
      expect(never({ a: "plain text" }).code).toBe(0);
    });
  });

  test("confidential never propagates an unreadable stdin descriptor", () => {
    const fd = openSync(plain, "r");
    try {
      const result = spawnSync(
        process.execPath,
        ["--no-env-file", bin("check-confidential"), "never"],
        {
          cwd: plain,
          env: { ...process.env, ...env },
          stdio: [fd, "pipe", "pipe"],
          encoding: "utf8",
        },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("EISDIR");
    } finally {
      closeSync(fd);
    }
  });

  test.each([
    ["missing", undefined],
    ["empty", []],
  ] as const)("a list with a %s never section refuses", (_, section) => {
    const r = never({ a: "plain text" }, plain, {
      SCAFFOLDING_CONFIDENTIAL_TERMS: listWith(section),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "The list has no never section, so the scan has no names to check. Run `check-confidential fetch` to refresh the cache, or point --list or SCAFFOLDING_CONFIDENTIAL_TERMS at a current list with a non-empty never section.",
    );
  });

  test("CI skips with a warning", () => {
    const r = never({ a: "QZX" }, plain, { CI: "true" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("CI: never scan skipped");
  });

  describe("never names in public commits", () => {
    let at: string;
    beforeAll(() => {
      at = repo({ "package.json": "{}", "a.md": "a\n" });
    });
    const staged = (text: string, terms = list) => {
      write(at, { "a.md": `a\n${text}\n` });
      prepareGit(at, ["add", "a.md"]);
      return run(at, [bin("check-confidential"), "--staged"], {
        ...env,
        SCAFFOLDING_CONFIDENTIAL_TERMS: terms,
      }).code;
    };

    test.each([
      ["QZX", 1],
      ["see qzx-workshop/", 1],
      ["ZWOX", 1],
      ["Brennwald", 1],
      ["brennwald", 1],
      ["bei Qzx", 0],
      ["zwox", 0],
      ["Zwox", 0],
      ["a marigold", 0],
      ["Marigold", 0],
    ])("returns %i for staged input %j", (text, expected) => {
      expect(staged(text), text).toBe(expected);
    });

    test.each([
      ["QZX Brennwald", 0],
      ["Acme Widgets", 1],
    ])("scans staged input %j with a list lacking never names", (text, expected) => {
      expect(staged(text, listWith(undefined))).toBe(expected);
    });

    test("refuses a never name in a commit message", () => {
      const msg = join(at, "MSG");
      writeFileSync(msg, "fix: deck for Brennwald\n");
      expect(run(at, [bin("check-confidential"), "--message-file", msg], env).code).toBe(1);
    });
  });
});

describe("check-confidential list source", () => {
  const names = join(temp(), "names.txt");
  writeFileSync(names, "Acme Widgets GmbH\n");
  const fresh = run(temp(), [bin("check-confidential"), "build", names]).out;
  const builtDaysAgo = (days: number, list = fresh) =>
    JSON.stringify({
      ...JSON.parse(list),
      built: new Date(Date.now() - days * 864e5).toISOString(),
    });
  const stubDir = temp();
  writeFileSync(
    join(stubDir, "gh"),
    '#!/bin/sh\necho "$*" >> "$GH_STUB_LOG"\n[ "$GH_STUB" = ok ] && exec cat "$GH_STUB_FILE"\necho "HTTP 404: Not Found" >&2\nexit 1\n',
    { mode: 0o755 },
  );

  function machine(opts: {
    gh: "ok" | "deny";
    remote?: string;
    cache?: string;
    cacheDays?: number;
  }) {
    const home = temp();
    const remote = join(home, "remote.json");
    writeFileSync(remote, opts.remote ?? fresh);
    const dir = repo({ "package.json": "{}", "a.md": "a\n" });
    const cache = join(dir, "node_modules/.cache/scaffolding/confidential-terms.json");
    if (opts.cache) {
      write(dir, { "node_modules/.cache/scaffolding/confidential-terms.json": opts.cache });
      const t = (Date.now() - (opts.cacheDays ?? 0) * 864e5) / 1000;
      utimesSync(cache, t, t);
    }
    const log = join(home, "gh.log");
    writeFileSync(log, "");
    write(dir, { "a.md": "a\nA visit to Acme Widgets.\n" });
    sh(dir, ["add", "a.md"]);
    const env = {
      HOME: home,
      PATH: `${stubDir}:${process.env.PATH}`,
      GH_STUB: opts.gh,
      GH_STUB_FILE: remote,
      GH_STUB_LOG: log,
      CI: "",
      SCAFFOLDING_CONFIDENTIAL_TERMS: "",
    };
    const check = (extra: Record<string, string> = {}, args = ["--staged"], input?: string) => {
      const overrides = { ...env, ...extra };
      const r = spawnSync(process.execPath, ["--no-env-file", bin("check-confidential"), ...args], {
        cwd: dir,
        env: { ...process.env, SCAFFOLDING_LOAD: "0", ...overrides },
        encoding: "utf8",
        input,
      });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean).length;
    return { dir, home, check, calls, cache };
  }

  test("fresh machine with access: fetches, caches and finds the term", () => {
    const m = machine({ gh: "ok" });
    const r = m.check();
    expect(r).toEqual({ code: 1, out: containingText("(Acme Widgets)") });
    expect(m.calls()).toBe(1);
    expect(readFileSync(m.cache, "utf8")).toBe(fresh);
    // Bun's own transpiler cache may land in HOME; the command writes nothing there.
    expect(readdirSync(m.home)).not.toContainEqual(matchingText(/^\.(?:config|cache)$/));
  });

  describe("the never scan's list", () => {
    const deck = JSON.stringify({ a: "QZX" });
    let withNever: string;
    beforeAll(() => {
      const neverNames = join(temp(), "never.txt");
      writeFileSync(neverNames, "QZX\n");
      withNever = run(temp(), [
        bin("check-confidential"),
        "build",
        names,
        "--never",
        neverNames,
      ]).out;
    });

    test("fetches and caches a list once for repeated scans", () => {
      const m = machine({ gh: "ok", remote: withNever });
      expect(m.check({}, ["never"], deck).out).toContain("(QZX)");
      expect(readFileSync(m.cache, "utf8")).toBe(withNever);
      m.check({}, ["never"], deck);
      expect(m.calls()).toBe(1);
    });

    test("refuses a list built ten days ago even if just fetched", () => {
      const result = machine({ gh: "ok", remote: builtDaysAgo(10, withNever) }).check(
        {},
        ["never"],
        deck,
      );
      expect(result).toEqual({
        code: 1,
        out: matchingText(
          /The list at .* was built 10 days ago and is too old to scan with\. To refresh the list, run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`\./,
        ),
      });
    });

    test("refreshes a usable list fetched before the never section existed", () => {
      const before = machine({ gh: "ok", remote: withNever, cache: fresh, cacheDays: 0.5 });
      expect(before.check({}, ["never"], deck).out).toContain("(QZX)");
      expect(before.calls()).toBe(1);
    });

    test("retries a missing never section at most hourly", () => {
      const denied = machine({ gh: "deny", cache: fresh, cacheDays: 0.5 });
      expect(denied.check({}, ["never"], deck).out).toContain(
        "The list has no never section, so the scan has no names to check. Run `check-confidential fetch` to refresh the cache, or point --list or SCAFFOLDING_CONFIDENTIAL_TERMS at a current list with a non-empty never section.",
      );
      expect(denied.check({}, ["never"], deck).out).toContain("copy without a never section");
      expect(denied.calls()).toBe(1);
    });
  });

  test("a copy fetched within the day is used without a fetch", () => {
    const m = machine({ gh: "deny", cache: fresh, cacheDays: 0.5 });
    expect(m.check().out).toContain("(Acme Widgets)");
    expect(m.calls()).toBe(0);
  });

  describe("a stale copy within 7 days", () => {
    let first: ReturnType<typeof run>, again: ReturnType<typeof run>;
    let firstFetches: number, totalFetches: number;
    beforeAll(() => {
      const m = machine({ gh: "deny", cache: builtDaysAgo(2), cacheDays: 2 });
      first = m.check();
      firstFetches = m.calls();
      again = m.check();
      totalFetches = m.calls();
    });

    test("warns and reports the term after a failed fetch", () => {
      expect(first.out).toContain(
        "gh: HTTP 404: Not Found. No valid term list was fetched, so run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`. Using the copy fetched before.",
      );
      expect(first.out).toContain("(Acme Widgets)");
      expect(first.out).not.toContain("[check-confidential] confidential terms:");
      expect(firstFetches).toBe(1);
    });

    test("does not retry a failed fetch within the hour", () => {
      expect(again.out).toContain("next fetch within the hour");
      expect(totalFetches).toBe(1);
    });
  });

  test("a stale copy is replaced when the fetch works", () => {
    const m = machine({ gh: "ok", cache: builtDaysAgo(2), cacheDays: 2 });
    m.check();
    expect(m.calls()).toBe(1);
    expect(readFileSync(m.cache, "utf8")).toBe(fresh);
  });

  test("a list built more than 7 days ago refuses, even freshly fetched", () => {
    const m = machine({ gh: "ok", remote: builtDaysAgo(10) });
    const r = m.check();
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      `The list at ${realpathSync(m.cache)} was built 10 days ago and is too old to scan with. To refresh the list, run \`gh auth login\` with an account in the hackersandwizards trainers team, then run \`check-confidential fetch\`.`,
    );
  });

  test("no access and no copy refuses the commit, even for text without a term", () => {
    const m = machine({ gh: "deny" });
    write(m.dir, { "a.md": "a\nnothing confidential\n" });
    sh(m.dir, ["add", "a.md"]);
    const r = m.check();
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "[check-confidential] confidential terms: gh: HTTP 404: Not Found. No valid term list was fetched, so run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`.",
    );
  });

  test.each([
    {
      scenario: "the staged scan opts into scanning without a list",
      settings: { gh: "deny" },
      flags: ["--staged", "--list-optional"],
      code: 0,
      finding:
        /gh: HTTP 404: Not Found\. No valid term list was fetched, so run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`\. No terms were scanned because --list-optional is set\./,
    },
    {
      scenario: "the staged scan requires a list",
      settings: { gh: "deny" },
      flags: ["--staged"],
      code: 1,
      finding:
        /gh: HTTP 404: Not Found\. No valid term list was fetched, so run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`\./,
    },
    {
      scenario: "the local list is stale",
      settings: { gh: "deny", cache: builtDaysAgo(10), cacheDays: 2 },
      flags: ["--staged", "--list-optional"],
      code: 1,
      finding:
        /The list at .* was built 10 days ago and is too old to scan with\. To refresh the list, run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`\./,
    },
    {
      scenario: "the available list matches a term",
      settings: { gh: "ok" },
      flags: ["--staged", "--list-optional"],
      code: 1,
      finding: /\(Acme Widgets\)/,
    },
    {
      scenario: "an index scan always needs a list",
      settings: { gh: "deny" },
      flags: ["--index", "--list-optional"],
      code: 1,
      finding:
        /gh: HTTP 404: Not Found\. No valid term list was fetched, so run `gh auth login` with an account in the hackersandwizards trainers team, then run `check-confidential fetch`\./,
    },
  ] as const)("checks an optional list when $scenario", ({ settings, flags, code, finding }) => {
    expect(machine(settings).check({}, [...flags])).toEqual({
      code,
      out: matchingText(finding),
    });
  });

  describe("--list-optional with a file this machine cannot read", () => {
    const optional = ["--staged", "--list-optional"];
    const PATH = `${stubDir}:/usr/bin:/bin`;
    let withoutList: ReturnType<typeof run>, withList: ReturnType<typeof run>;
    const unreadFiles = (dir: string) => {
      write(dir, { "a.md": "a\n", "talk.pdf": "%PDF-1.4", "shot.png": "not a PNG" });
      prepareGit(dir, ["add", "a.md", "shot.png", "talk.pdf"]);
    };

    beforeAll(() => {
      const none = machine({ gh: "deny" });
      unreadFiles(none.dir);
      withoutList = none.check({ PATH }, optional);
      const list = join(none.home, "list.json");
      writeFileSync(list, fresh);
      withList = none.check({ PATH, SCAFFOLDING_CONFIDENTIAL_TERMS: list }, optional);
    });

    test("passes the unread file without a list and reports both files", () => {
      expect(withoutList.code, withoutList.out).toBe(0);
      expect(withoutList.out).toContain(
        "shot.png: Image text could not be scanned because the file could not be decoded or OCR was unavailable. Replace the image with a readable export and rerun the scan.",
      );
      expect(withoutList.out).toContain("talk.pdf: PDF not read");
      expect(withoutList.out).toContain("--list-optional: passed unread");
    });

    test("refuses an unread file after the list becomes available", () => {
      expect(withList.code, withList.out).toBe(1);
      expect(withList.out).toContain(
        "shot.png: Image text could not be scanned because the file could not be decoded or OCR was unavailable. Replace the image with a readable export and rerun the scan.",
      );
    });

    test("does not pass an unread file with a stale list", () => {
      const stale = machine({ gh: "deny", cache: builtDaysAgo(10), cacheDays: 2 });
      write(stale.dir, { "shot.png": "not a PNG" });
      prepareGit(stale.dir, ["add", "shot.png"]);
      expect(stale.check({ PATH }, optional).out).not.toContain("passed unread");
    });
  });

  describe("--list-optional without a local copy", () => {
    let first: ReturnType<typeof run>,
      again: ReturnType<typeof run>,
      strict: ReturnType<typeof run>;
    let afterRetry: number, afterStrict: number, afterHour: number;
    beforeAll(() => {
      const m = machine({ gh: "deny" });
      const optional = ["--staged", "--list-optional"];
      first = m.check({}, optional);
      again = m.check({}, optional);
      afterRetry = m.calls();
      strict = m.check();
      afterStrict = m.calls();
      const attempt = `${m.cache}.attempt`;
      const hourAgo = (Date.now() - 3_700_000) / 1000;
      utimesSync(attempt, hourAgo, hourAgo);
      m.check({}, optional);
      afterHour = m.calls();
    });
    test("passes the first optional scan", () => {
      expect(first.code, first.out).toBe(0);
    });
    test("passes a repeat within the hour without asking again", () => {
      expect(again.code, again.out).toBe(0);
      expect(again.out).toContain("next fetch within the hour");
      expect(afterRetry).toBe(1);
    });
    test("tries again and refuses a strict commit scan", () => {
      expect(strict.code, strict.out).toBe(1);
      expect(afterStrict).toBe(2);
    });
    test("retrieves an optional list again after the hour", () => {
      expect(afterHour).toBe(3);
    });
  });

  test("CI skips the audit's term step without fetching, the path rule still holds", () => {
    const m = machine({ gh: "deny" });
    expect(m.check({ CI: "true" }, ["--index"]).code).toBe(0);
    expect(m.calls()).toBe(0);
    write(m.dir, { "docs/agent-work/shot.png": "x" });
    sh(m.dir, ["add", "docs/agent-work/shot.png"]);
    expect(m.check({ CI: "true" }, ["--index"]).out).toContain(
      "docs/agent-work/shot.png: binary file in docs/agent-work not read: no OCR in CI. Remove the binary from docs/agent-work/ or replace it with Markdown/text; only if it must live in this public repo, verify it locally and add an entry with a reason in package.json scaffolding.allow",
    );
  });

  test("a PDF that cannot be read is refused", () => {
    const m = machine({ gh: "ok" });
    write(m.dir, { "a.md": "a\n", "talk.pdf": "%PDF-1.4" });
    sh(m.dir, ["add", "a.md", "talk.pdf"]);
    const r = m.check({ PATH: `${stubDir}:/usr/bin:/bin` });
    expect(r.out).toContain("talk.pdf: PDF not read");
    expect(r.code).toBe(1);
  });
});
