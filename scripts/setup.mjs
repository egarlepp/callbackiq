/**
 * One-step setup for CallbackIQ. From the app folder, after cloning:
 *
 *   npm run setup             install, then check this computer can run the app
 *   npm run setup -- --start  the same, then start the app
 *   npm run setup:update      git pull, install, check (stop the app first)
 *   npm run setup -- --check  only the checks, nothing installed
 *
 * Plain JavaScript with no dependencies, because it runs before `npm ci` has
 * installed anything. The checks themselves are in src/lib/setup/checks.ts
 * and run through tsx once the install is done. Nothing here sends data
 * anywhere except what git and npm themselves download.
 */
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIN_NODE_MAJOR = 22;
const PORT = 3000;
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const USAGE = `Usage: npm run setup [-- options]

  (no options)  Install the exact tested packages (npm ci), then check this computer
  --start       Start the app afterwards (http://127.0.0.1:${PORT})
  --update      Get the newest version first (git pull --ff-only); stop the app before
  --check       Only run the checks; install nothing
  --dry-run     Print the steps without running them
  --help        Show this text
`;

/** The steps setup runs for a set of flags, in order. Exported for the tests. */
export function plan(flags) {
  if (flags.check) return flags.start ? ["checks", "start"] : ["checks"];
  const steps = [];
  if (flags.update) steps.push("app-stopped", "git-pull");
  steps.push("npm-ci", "checks");
  if (flags.start) steps.push("start");
  return steps;
}

/** Reads the flags; unknown ones are an error so a typo doesn't silently install. */
export function parseFlags(argv) {
  const known = new Set(["--start", "--update", "--check", "--dry-run", "--help"]);
  const unknown = argv.filter((a) => !known.has(a));
  return {
    start: argv.includes("--start"),
    update: argv.includes("--update"),
    check: argv.includes("--check"),
    dryRun: argv.includes("--dry-run"),
    help: argv.includes("--help"),
    unknown,
  };
}

const STEP_TEXT = {
  "app-stopped": `Make sure CallbackIQ isn't running (port ${PORT} free)`,
  "git-pull": "Get the newest version: git pull --ff-only",
  "npm-ci": "Install the exact tested packages: npm ci",
  checks: "Check this computer: Node, Git, ffmpeg, native packages, data folder, speech models, port",
  start: `Start the app: npm run dev (http://127.0.0.1:${PORT})`,
};

function say(line = "") {
  process.stdout.write(`${line}\n`);
}

function stop(message, code = 1) {
  process.stderr.write(`\nSetup stopped: ${message}\n`);
  process.exit(code);
}

/** How to run npm itself: through the npm that started us, else the one beside node, else the shell. */
function npmCommand(args) {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  const cli = candidates.find((c) => c && /npm-cli\.js$/.test(c) && existsSync(c));
  if (cli) return { command: process.execPath, args: [cli, ...args], shell: false };
  return { command: process.platform === "win32" ? "npm.cmd" : "npm", args, shell: process.platform === "win32" };
}

function run(command, args, { shell = false } = {}) {
  const result = spawnSync(command, args, { cwd: appDir, stdio: "inherit", shell, windowsHide: true });
  if (result.error) return { ok: false, reason: result.error.message };
  return { ok: result.status === 0, reason: `exited with code ${result.status}` };
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function runStep(step) {
  say(`\n== ${STEP_TEXT[step]}`);
  if (step === "app-stopped") {
    if (!(await portIsFree(PORT))) {
      stop(`port ${PORT} is in use. Stop CallbackIQ first (Ctrl+C in its window), because npm ci can't replace files the running app holds open.`);
    }
    say("   Not running. If you are several versions behind, download a backup first (Settings, Backup and export).");
    return;
  }
  if (step === "git-pull") {
    if (!existsSync(path.join(appDir, ".git"))) stop("this folder isn't a git clone, so it can't be updated with git pull.");
    const pulled = run("git", ["pull", "--ff-only"]);
    if (!pulled.ok) stop(`git pull ${pulled.reason}. If you changed files here, commit or stash them, then run npm run setup:update again.`);
    return;
  }
  if (step === "npm-ci") {
    const npm = npmCommand(["ci", "--no-audit", "--no-fund"]);
    const installed = run(npm.command, npm.args, { shell: npm.shell });
    if (!installed.ok) stop(`npm ci ${installed.reason}. The lines above say why; a network or proxy problem is the usual cause.`);
    return;
  }
  if (step === "checks") {
    const tsx = path.join(appDir, "node_modules", "tsx", "dist", "cli.mjs");
    if (!existsSync(tsx)) stop("the packages aren't installed yet. Run npm run setup without --check.");
    const checked = run(process.execPath, [tsx, path.join("scripts", "setup-check.ts")]);
    if (!checked.ok) stop("fix the [FAIL] lines above, then run npm run setup again.");
    return;
  }
  if (step === "start") {
    const npm = npmCommand(["run", "dev"]);
    say(`   Open http://127.0.0.1:${PORT} in Chrome or Edge. Press Ctrl+C here to stop the app.\n`);
    const child = spawn(npm.command, npm.args, { cwd: appDir, stdio: "inherit", shell: npm.shell });
    process.on("SIGINT", () => child.kill("SIGINT"));
    child.on("exit", (code) => process.exit(code ?? 0));
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.help) {
    say(USAGE);
    return;
  }
  if (flags.unknown.length > 0) stop(`unknown option ${flags.unknown.join(", ")}.\n\n${USAGE}`, 2);
  if (flags.check && flags.update) stop("--check installs nothing, so it can't be combined with --update.", 2);

  const major = Number(/^v(\d+)\./.exec(process.version)?.[1] ?? 0);
  if (major < MIN_NODE_MAJOR) {
    const hint = process.platform === "win32" ? "winget install OpenJS.NodeJS.LTS" : process.platform === "darwin" ? "brew install node" : "https://nodejs.org";
    stop(`Node.js ${process.version} is too old; CallbackIQ needs ${MIN_NODE_MAJOR} or newer. Install it (${hint}), open a new terminal and run npm run setup again.`);
  }

  const steps = plan(flags);
  say(`CallbackIQ setup in ${appDir}`);
  if (flags.dryRun) {
    steps.forEach((s, i) => say(`  ${i + 1}. ${STEP_TEXT[s]}`));
    return;
  }
  for (const step of steps) await runStep(step);
  if (!steps.includes("start")) {
    say("\nSetup finished. Start the app with npm run dev, then open http://127.0.0.1:3000 and follow the Guide (book icon in the header).");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
