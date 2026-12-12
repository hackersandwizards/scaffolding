import { expect, test } from "vitest";
import { findHolds, redLine } from "../lib/external-raise.ts";

/** A gate red while any of `breaking` rises, counting its runs. */
function gateBrokenBy(...breaking: string[]) {
  const runs: string[][] = [];
  const gate = (held: string[]) => {
    runs.push(held);
    const red = breaking.find((name) => !held.includes(name));
    return Promise.resolve(red && `TypeError: ${red} breaks`);
  };
  return { runs, gate };
}
const names = ["a", "b", "c", "d", "e", "f", "g", "h"];

test("holds the one package that reds the gate and raises the rest", async () => {
  const { runs, gate } = gateBrokenBy("f");
  const holds = await findHolds(names, "TypeError: f breaks", gate);
  expect(holds).toEqual(new Map([["f", "TypeError: f breaks"]]));
  // Three halvings of eight, then the raise without f.
  expect(runs.length).toBe(4);
});

test("holds each of two packages that red the gate, with its own red line", async () => {
  const { gate } = gateBrokenBy("b", "g");
  const holds = await findHolds(names, "TypeError: b breaks", gate);
  expect(holds).toEqual(
    new Map([
      ["b", "TypeError: b breaks"],
      ["g", "TypeError: g breaks"],
    ]),
  );
});

test("holds the first package where it alone reds the gate", async () => {
  const { gate } = gateBrokenBy("a");
  expect(await findHolds(names, "TypeError: a breaks", gate)).toEqual(
    new Map([["a", "TypeError: a breaks"]]),
  );
});

test("holds nothing where the gate stays red with every package held", async () => {
  const runs: string[][] = [];
  const red = (held: string[]) => (runs.push(held), Promise.resolve("Error: red at HEAD"));
  expect(await findHolds(names, "Error: red at HEAD", red)).toBeUndefined();
  expect(runs.at(-1)).toEqual(names);
});

test("the red line is the first error line, colour codes and error counts aside", () => {
  const out =
    "\u001B[31m✓ 0 errors\u001B[0m\nstep ok\n\u001B[31mTypeError: x is not a function\u001B[0m\nError: later\n";
  expect(redLine(out)).toBe("TypeError: x is not a function");
  expect(redLine("lint\n  exited 1  \n")).toBe("exited 1");
  expect(redLine("$ test || echo Error\nfailed\n")).toBe("failed");
  expect(redLine("")).toBe("no output");
});

test("the red line under a test runner's banner is the cause it names", () => {
  const vitest = [
    "⎯⎯⎯⎯⎯⎯ Unhandled Error ⎯⎯⎯⎯⎯⎯⎯",
    "Error: [vitest-pool]: Failed to start forks worker",
    "Caused by: TypeError: decompress is not a function",
  ].join("\n");
  expect(redLine(vitest)).toBe("Caused by: TypeError: decompress is not a function");
  expect(redLine("⎯ Unhandled Error ⎯\nError: [vitest-pool]: failed")).toBe(
    "Error: [vitest-pool]: failed",
  );
});
