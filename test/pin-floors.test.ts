import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { pinFloorFindings } from "../lib/pin-floors.ts";
import { testDirectory } from "./test-directory.ts";

const pin = (repo: string, version: string) =>
  `git+https://github.com/hackersandwizards/${repo}.git#v${version}`;
function consumerWith(brand: string | undefined) {
  const dir = testDirectory();
  const own = { "@hackersandwizards/admin": pin("admin", "1.0.0") };
  const devDependencies = brand ? { ...own, "@hackersandwizards/brand": pin("brand", brand) } : own;
  writeFileSync(join(dir.folder, "package.json"), JSON.stringify({ name: "c", devDependencies }));
  const engine = join(dir.folder, "node_modules/@hackersandwizards/admin");
  mkdirSync(engine, { recursive: true });
  writeFileSync(
    join(engine, "package.json"),
    JSON.stringify({
      name: "@hackersandwizards/admin",
      devDependencies: { "@hackersandwizards/brand": pin("brand", "2.10.0") },
    }),
  );
  return dir;
}

test("a pin older than the one an installed engine was checked against is red", () => {
  using dir = consumerWith("2.9.0");
  expect(pinFloorFindings(dir.folder).map((finding) => finding.text)).toEqual([
    "@hackersandwizards/brand#v2.9.0",
  ]);
});

test("a pin at or above the engine's passes, and a package the consumer does not pin is not checked", () => {
  using level = consumerWith("2.10.0");
  using unpinned = consumerWith(undefined);
  expect(pinFloorFindings(level.folder)).toEqual([]);
  expect(pinFloorFindings(unpinned.folder)).toEqual([]);
});
