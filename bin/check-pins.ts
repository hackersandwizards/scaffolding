#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { help } from "../lib/help.ts";
import { pinFloorFindings } from "../lib/pin-floors.ts";
import { finish, repoRoot } from "../lib/repo.ts";

help("check-pins");
const started = performance.now();
finish("pins", pinFloorFindings(repoRoot()), started);
