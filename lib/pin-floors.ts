import { join } from "node:path";
import { ourRepository, readPackage, type Finding, type Package } from "./repo.ts";

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const PIN = /^git\+[^#]+#v(\d+\.\d+\.\d+)$/;

/** Our Git pins in a manifest, name to version, the package's own name left out. */
export function ourPins(pkg: Package): Map<string, string> {
  const pins = new Map<string, string>();
  for (const field of FIELDS)
    for (const [name, spec] of Object.entries((pkg[field] ?? {}) as Record<string, string>)) {
      const version = PIN.exec(spec)?.[1];
      if (version && ourRepository(spec) && name !== pkg.name) pins.set(name, version);
    }
  return pins;
}

/**
 * A package of ours that both this repository and an installed engine pin is pinned here at least
 * at the engine's version, the one the engine's own gate ran against. A package this repository
 * does not pin is not checked: the engine brings its own.
 */
export function pinFloorFindings(root: string): Finding[] {
  const pins = ourPins(readPackage(root));
  const findings: Finding[] = [];
  for (const engine of pins.keys())
    for (const [name, floor] of ourPins(readPackage(join(root, "node_modules", engine)))) {
      const pinned = pins.get(name);
      if (pinned === undefined || Bun.semver.order(pinned, floor) >= 0) continue;
      findings.push({
        check: "pins",
        path: "package.json",
        text: `${name}#v${pinned}`,
        message: `${engine} is checked against ${name} v${floor}, older than this pin: raise it with bun run raise-pins, then commit package.json and bun.lock`,
      });
    }
  return findings;
}
