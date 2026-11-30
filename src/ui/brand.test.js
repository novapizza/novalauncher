import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findNovasuite } from "../snapshot.js";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");

test("the sidebar brand mark is novasuite's icon", () => {
  const brand = html.match(/<div class="brand">([\s\S]*?)<div>/);
  assert.ok(brand, "brand block exists");
  assert.match(brand[1], /<img class="brand-mark" src="novasuite-icon\.svg" alt="" \/>/);
  assert.ok(existsSync(new URL("./novasuite-icon.svg", import.meta.url)), "novasuite-icon.svg exists");
});

// Proves the launcher's copy is novasuite's icon, not a hand-made one.
test("the launcher's novasuite icon matches novasuite's favicon.svg", (t) => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const novasuite = process.env.NOVASUITE_DIR ?? findNovasuite(repoRoot, existsSync);
  if (!novasuite) {
    t.skip("novasuite checkout not found; set NOVASUITE_DIR");
    return;
  }
  assert.equal(
    readFileSync(new URL("./novasuite-icon.svg", import.meta.url), "utf8"),
    readFileSync(join(novasuite, "public", "favicon.svg"), "utf8"),
  );
});
