import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// An effect written as `useEffect(() => call(), …)` hands call()'s result to React as its cleanup.
// scrollIntoView() returns a Promise in new WebView2, which blanked the app after creating a server.
test("effects use a block body, so they never return a value by accident", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
  const bad = files.filter((f) => /use(Layout)?Effect\(\(\) => [^{]/.test(readFileSync(`src/${f}`, "utf8")));
  assert.deepEqual(bad, []);
});
