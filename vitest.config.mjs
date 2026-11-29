import { mergeConfig } from "vitest/config";
import shared from "@hackersandwizards/scaffolding/vitest";

// The suites start gates, git and browsers in fixture repositories: half the cores as workers keeps
// files side by side without starving the processes each file starts.
export default mergeConfig(shared, { test: { maxWorkers: "50%" } });
