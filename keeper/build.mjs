// Bundles each service to one CommonJS file in dist/ (Node 22). Dependencies come from ../node_modules.
import { build } from "esbuild";

const entries = ["keeper", "bots", "indexer", "status", "setup", "macro", "flagship", "predict", "predict-setup"];
await build({
  entryPoints: Object.fromEntries(entries.map((e) => [e, `src/${e}.ts`])),
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: false,
  minify: false,
  legalComments: "none",
  logLevel: "info",
  // optional native speedups of web3.js deps; pure-JS fallbacks are used
  external: ["bufferutil", "utf-8-validate"],
});
