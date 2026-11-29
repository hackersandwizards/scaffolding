import { describe, expect, test } from "vitest";
import { deepest, gateDepth, raisedPins } from "../lib/gate-depth.ts";
import type { Package } from "../lib/repo.ts";

const pin = (repo: string, version: string) =>
  `git+https://github.com/hackersandwizards/${repo}.git#v${version}`;
const manifest = (scaffolding: string, brand: string, extra: object = {}) => ({
  name: "consumer",
  devDependencies: {
    "@hackersandwizards/scaffolding": pin("scaffolding", scaffolding),
    "@hackersandwizards/brand": pin("brand", brand),
  },
  ...extra,
});
const skeleton = new Set([".githooks/pre-push"]);
const before = manifest("5.0.0", "2.0.0");

describe("raisedPins", () => {
  test("names the pins whose tag rose", () => {
    expect(raisedPins(before, manifest("5.1.0", "2.0.0"))).toEqual([
      "@hackersandwizards/scaffolding",
    ]);
  });

  test("gives no list where package.json changed beside the pins", () => {
    expect(raisedPins(before, manifest("5.1.0", "2.0.0", { scripts: { x: "y" } }))).toBeUndefined();
  });
});

describe("gateDepth", () => {
  const grade = (paths: string[], after: Package, deploy = true) =>
    gateDepth({ deploy, paths, before, after, skeleton });

  test("runs the changed gate off a deployment branch", () => {
    expect(grade(["src/page.ts"], before, false)).toBe("changed");
  });

  test("runs the changed gate where only agent files change", () => {
    expect(grade([".claude/rules/git.md", ".agents/skills"], before)).toBe("changed");
  });

  test("leaves the browser out where only a tool pin rose", () => {
    const after = manifest("5.1.0", "2.0.0");
    expect(grade(["package.json", "bun.lock", ".githooks/pre-push"], after)).toBe("no-browser");
  });

  test("runs the full gate where a package that ships rose", () => {
    expect(grade(["package.json", "bun.lock"], manifest("5.1.0", "2.1.0"))).toBe("full");
  });

  test("runs the full gate where a tool raise comes with any other path", () => {
    expect(grade(["package.json", "src/page.ts"], manifest("5.1.0", "2.0.0"))).toBe("full");
  });

  test("takes the deepest of several branch updates", () => {
    expect(deepest(["changed", "full", "no-browser"])).toBe("full");
    expect(deepest([])).toBe("changed");
  });
});
