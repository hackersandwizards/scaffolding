import { mergeConfig } from "vitest/config";
import shared from "@hackersandwizards/scaffolding/vitest";

// The suites start gates, git and browsers in fixture repositories: half the cores as workers keeps
// files side by side without starving the processes each file starts.
// In a fixture without node_modules, Bun would download a package the fixture lacks and may print a
// cache warning into the output a test pins. The gate's own BUN_OPTIONS stay.
export default mergeConfig(shared, {
  test: {
    maxWorkers: "50%",
    env: { BUN_OPTIONS: `${process.env.BUN_OPTIONS ?? ""} --no-install`.trim() },
  },
});
