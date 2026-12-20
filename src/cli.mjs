import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger } from "./ledger.mjs";
import { resumeCycle, runCycle } from "./crew.mjs";
import { parseShiftLog, summarizeShiftLog } from "./shift-stats.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUNS = join(ROOT, "runs");

function makeLog(runId) {
  mkdirSync(RUNS, { recursive: true });
  const file = join(RUNS, `${runId}.jsonl`);
  return (step, data) => {
    const entry = { at: new Date().toISOString(), runId, step, ...data };
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [command = "scan", ...args] = process.argv.slice(2);
  const targetDir = resolve(process.env.TARGET_REPO || ROOT);
  const ledger = new Ledger(join(RUNS, "ledger.json"));
  if (process.env.TIRION_MODEL_READY === "1") ledger.clearQueued();
  const runId = `run-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const log = makeLog(runId);

  if (command === "scan") {
    const { result, state } = await runCycle({ targetDir, ledger, runsDir: RUNS, log });
    process.stdout.write(`cycle ${result.status}; gate=${state.gate?.status}; results=${state.results.length}\n`);
    return;
  }

  if (command === "night") {
    // Unattended shift: repeat cycles until the duration elapses. Defaults
    // match the hackathon's 6-hour rule; flags exist for demos and tests.
    const hours = Number(args.find((a) => a.startsWith("--hours="))?.split("=")[1] || 6);
    const intervalMin = Number(args.find((a) => a.startsWith("--interval-min="))?.split("=")[1] || 15);
    const deadline = Date.now() + hours * 3600_000;
    log("shift-start", { hours, intervalMin, targetDir });
    let cycle = 0;
    while (Date.now() < deadline) {
      cycle += 1;
      log("cycle-start", { cycle });
      try {
        const { result } = await runCycle({ targetDir, ledger, runsDir: RUNS, log });
        log("cycle-end", { cycle, status: result.status });
      } catch (error) {
        log("cycle-error", { cycle, error: String(error?.message || error) });
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      log("heartbeat", { cycle, nextCycleInMin: Math.min(intervalMin, remaining / 60000) });
      await sleep(Math.min(intervalMin * 60000, remaining));
    }
    log("shift-end", { cycles: cycle, ledger: ledger.summary() });
    return;
  }

  if (command === "resume") {
    const resumed = await resumeCycle({ targetDir, ledger, runsDir: RUNS, log });
    process.stdout.write(resumed ? `resumed: ${resumed.result.status}\n` : "no checkpoint to resume\n");
    return;
  }

  if (command === "report") {
    process.stdout.write(`${JSON.stringify({ ledger: ledger.summary() }, null, 2)}\n`);
    return;
  }

  if (command === "stats") {
    // Summarise every shift log in runs/ — the 6-hour run proof at a glance.
    const files = existsSync(RUNS)
      ? readdirSync(RUNS).filter((name) => name.endsWith(".jsonl") && name !== "checkpoints.jsonl").sort()
      : [];
    const shifts = files.map((name) => ({
      file: name,
      ...summarizeShiftLog(parseShiftLog(readFileSync(join(RUNS, name), "utf8")))
    }));
    process.stdout.write(`${JSON.stringify({ shifts, ledger: ledger.summary() }, null, 2)}\n`);
    return;
  }

  console.error(`unknown command: ${command} (use scan | night | resume | report | stats)`);
  process.exitCode = 2;
}

await main();
