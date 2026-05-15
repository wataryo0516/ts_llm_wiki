#!/usr/bin/env node
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import { spawn } from "child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliTs = resolve(__dirname, "../src/cli.ts");

const child = spawn(process.execPath, ["--import", "tsx", cliTs, ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: false,
});

child.on("error", (err) => {
  process.stderr.write(`Failed to start wiki cli: ${err.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.stderr.write(`wiki cli terminated by signal: ${signal}\n`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
