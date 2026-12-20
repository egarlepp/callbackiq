/**
 * Checks this computer can run CallbackIQ. `npm run setup` runs it after
 * installing; run it on its own any time with:
 *
 *   npm run setup:check
 *
 * Reads .env.local like the app does. Exits 1 when something would stop the
 * app from starting; warnings (no ffmpeg, no speech model) don't.
 */
import { formatResults, runSetupChecks, summarize } from "../src/lib/setup/checks";
import { loadEnv, out } from "./_shared";

loadEnv();
const results = await runSetupChecks(process.cwd());
out("");
for (const line of formatResults(results)) out(line);
const { failed, warnings } = summarize(results);
out("");
if (failed > 0) {
  out(`${failed} problem(s) must be fixed before the app can start.`);
  process.exit(1);
}
out(warnings > 0 ? `Ready, with ${warnings} warning(s) above.` : "Ready.");
