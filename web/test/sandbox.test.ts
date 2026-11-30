// The guard every test with paperboatd or podman goes through (scripts/sandbox.sh): with nothing set it refuses or
// makes a sandbox of its own, never the user's home, daemon or podman store.
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("scripts/sandbox.sh: refuses outside a sandbox, -- makes one where nothing is yours", { timeout: 120_000 }, () => {
  execFileSync(new URL("../../scripts/sandbox-test.sh", import.meta.url).pathname, { stdio: "inherit" });
});
