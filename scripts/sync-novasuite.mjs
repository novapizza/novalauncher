// npm run sync: copies novasuite's product list into the launcher bundle
// (src/ui/catalog.data.js). Reads novasuite's src/lib/products.ts; never writes there.
// Set NOVASUITE_DIR when novasuite is not a sibling of this repo.
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSnapshot, findNovasuite, renderSnapshotModule } from "../src/snapshot.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const novasuite = process.env.NOVASUITE_DIR ?? findNovasuite(repoRoot, existsSync);
const productsFile = novasuite && join(novasuite, "src", "lib", "products.ts");

if (!productsFile || !existsSync(productsFile)) {
  console.error("novasuite checkout not found. Set NOVASUITE_DIR to the folder that holds src/lib/products.ts.");
  process.exit(1);
}

const snapshot = buildSnapshot(await import(pathToFileURL(productsFile).href));
const target = join(repoRoot, "src", "ui", "catalog.data.js");
writeFileSync(target, renderSnapshotModule(snapshot));
console.log(`Wrote ${snapshot.products.length} products and ${snapshot.groups.length} groups from ${productsFile}`);
