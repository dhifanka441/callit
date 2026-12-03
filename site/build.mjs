import * as esbuild from "esbuild";

const target = process.argv[2] || "app";
const entry = target === "probe" ? "src/probe.js" : "src/app.js";
const outfile = target === "probe" ? "assets/probe.js" : "assets/app.js";

await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  outfile,
  platform: "browser",
  format: "iife",
  target: ["es2020"],
  inject: ["./src/shims.js"],
  minify: target === "app",
  alias: { fs: "./src/stubs/fs.js", process: "process/browser.js" },
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  logLevel: "info",
});
console.log("built", outfile);
