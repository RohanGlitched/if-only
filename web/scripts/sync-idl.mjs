// Copies the program IDL from ../sdk/idl into lib/idl so deploys of web/ alone can decode accounts.
// usage: node scripts/sync-idl.mjs
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "sdk", "idl", "if_only.json");
const dst = join(here, "..", "lib", "idl", "if_only.json");
if (!existsSync(src)) {
  console.log("No IDL at", src, "- keeping the bundled copy.");
  process.exit(0);
}
mkdirSync(dirname(dst), { recursive: true });
copyFileSync(src, dst);
console.log("IDL synced to", dst);
