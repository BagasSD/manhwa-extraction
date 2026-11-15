import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = resolve(root, "backend");
const frontendDir = resolve(root, "frontend");
const backendPython = process.platform === "win32"
  ? resolve(backendDir, ".venv", "Scripts", "python.exe")
  : resolve(backendDir, ".venv", "bin", "python");
const pythonCommand = existsSync(backendPython)
  ? backendPython
  : process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const backendOnly = process.argv.includes("--backend-only");

const commands = [
  {
    name: "backend",
    command: pythonCommand,
    args: ["-m", "uvicorn", "app.main:app", "--reload", "--host", "127.0.0.1", "--port", "8000"],
    cwd: backendDir,
  },
  ...(!backendOnly ? [{
    name: "frontend",
    command: npmCommand,
    args: ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5173"],
    cwd: frontendDir,
  }] : []),
];

const children = commands.map(({ name, command, args, cwd }) => {
  console.log(`[${name}] starting`);
  const child = spawn(command, args, {
    cwd,
    env: process.env,
    stdio: "inherit",
    shell: process.platform === "win32" && command.endsWith(".cmd"),
  });
  child.on("error", (error) => {
    console.error(`[${name}] failed to start: ${error.message}`);
    process.exitCode = 1;
    stopChildren("SIGTERM");
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      process.exitCode = code ?? (signal ? 1 : 0);
      stopChildren("SIGTERM");
    }
  });
  return child;
});

let stopping = false;
function stopChildren(signal) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  }
}

process.on("SIGINT", () => {
  process.exitCode = 130;
  stopChildren("SIGINT");
});
process.on("SIGTERM", () => {
  process.exitCode = 143;
  stopChildren("SIGTERM");
});
