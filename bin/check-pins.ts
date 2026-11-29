#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { pinFloorFindings } from "../lib/pin-floors.ts";
import { finish, repoRoot } from "../lib/repo.ts";

const started = performance.now();
finish("pins", pinFloorFindings(repoRoot()), started);
