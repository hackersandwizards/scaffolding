import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { BinaryContentScanner } from "../lib/confidential-binaries.ts";
import * as input from "../lib/confidential-input.ts";
import { ConfidentialTermMatcher, createTermHasher } from "../lib/confidential-terms.ts";

type OcrWordsFixture = { scan: () => string; dictionary: string; executable: string };
const salt = "sample-salt";
const matcher = new ConfidentialTermMatcher(salt, 1, new Set([createTermHasher(salt)("platfo")]));

function withOcrWordsFixture(
  where: string,
  text: string,
  run: (fixture: OcrWordsFixture) => void,
): void {
  const dir = mkdtempSync(join(tmpdir(), "bin-ocr-words-"));
  try {
    const ocrSource = join(dir, "ocr.swift");
    const source = "// ocr";
    const digest = createHash("sha256").update(source).digest("hex").slice(0, 12);
    const executable = join(dir, `ocr-${digest}`);
    const dictionary = join(dir, "words");
    const files = [{ where, data: Buffer.from(text) }];
    writeFileSync(ocrSource, source);
    writeFileSync(executable, `#!/bin/sh\nprintf '== %s\\n%s\\n' "$1" '${text}'\n`, {
      mode: 0o755,
    });
    const readDictionary = input.readConfidentialDictionary;
    using _dictionaryRead = vi
      .spyOn(input, "readConfidentialDictionary")
      .mockImplementation(() => readDictionary(dictionary));
    const scan = () =>
      new BinaryContentScanner(dir, expect.unreachable, expect.unreachable)
        .scanAll(files, [], ocrSource)
        .get(where) ?? "";
    run({ scan, dictionary, executable });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.each([
  {
    scenario: "joins a dictionary word from fresh OCR",
    where: "shot.png",
    text: "PLATFO RM",
    hits: [],
  },
  { scenario: "joins a plural from fresh OCR", where: "shot.png", text: "PLATFO RMS", hits: [] },
  {
    scenario: "keeps a name beside another capital word",
    where: "shot.png",
    text: "PLATFO KITCHEN",
    hits: ["PLATFO"],
  },
  {
    scenario: "keeps fragments on different OCR lines",
    where: "shot.png",
    text: "PLATFO\nRM",
    hits: ["PLATFO"],
  },
  { scenario: "keeps plain file text", where: "sample.txt", text: "PLATFO RM", hits: ["PLATFO"] },
])("BinaryContentScanner $scenario", ({ where, text, hits }) => {
  withOcrWordsFixture(where, text, ({ scan, dictionary }) => {
    writeFileSync(dictionary, "platform\nkitchen\n");
    expect([...matcher.matchPublicTexts([scan()])]).toEqual(hits);
  });
});

test("BinaryContentScanner keeps OCR text when the dictionary is missing", () => {
  withOcrWordsFixture("shot.png", "PLATFO RM", ({ scan }) => {
    expect([...matcher.matchPublicTexts([scan()])]).toEqual(["PLATFO"]);
  });
});

test("BinaryContentScanner joins a dictionary word from cached OCR", () => {
  withOcrWordsFixture("shot.png", "PLATFO RM", ({ scan, dictionary, executable }) => {
    scan();
    writeFileSync(executable, "#!/bin/sh\nexit 1\n");
    writeFileSync(dictionary, "platform\n");
    const scanned = scan();
    expect([...matcher.matchPublicTexts([scanned])]).toEqual([]);
    expect(scanned).toContain("PLATFORM");
  });
});
