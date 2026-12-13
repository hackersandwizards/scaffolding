#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { help } from "../lib/help.ts";
import { pushOwn } from "../lib/push-own.ts";
import { repoRoot, withoutEnvFile } from "../lib/repo.ts";

help("push-own");
withoutEnvFile("push-own");
try {
  await pushOwn(
    { dir: repoRoot(), print: (line) => process.stderr.write(line) },
    process.argv.slice(2),
  );
} catch (error) {
  console.error(`[push-own] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
