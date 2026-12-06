import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { sweepFixtures } from "./checks-fixture.ts";

function removeSweepTestRoot(root: string, stage: string): void {
  if (existsSync(stage)) chmodSync(stage, 0o700);
  rmSync(root, { recursive: true, force: true });
}

test("sweepFixtures removes an old fixture with a read-only stage", () => {
  const root = mkdtempSync(join(tmpdir(), "fixture-sweep-"));
  const fixture = join(root, "scaffolding-test-old");
  const stage = join(fixture, ".install-stage");
  try {
    mkdirSync(stage, { recursive: true });
    writeFileSync(join(stage, "file"), "fixture");
    chmodSync(stage, 0o500);
    const old = new Date(Date.now() - 3_601_000);
    utimesSync(fixture, old, old);

    sweepFixtures(root);

    expect(existsSync(fixture)).toBe(false);
  } finally {
    removeSweepTestRoot(root, stage);
  }
});

test("sweepFixtures keeps a fixture younger than an hour", () => {
  const root = mkdtempSync(join(tmpdir(), "fixture-sweep-"));
  try {
    const fixture = join(root, "scaffolding-test-young");
    mkdirSync(fixture);

    sweepFixtures(root);

    expect(existsSync(fixture)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
