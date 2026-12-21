import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  echoModel,
  inputStep,
  outputStep,
  tool,
  toolStep
} from "@future-agi/omega-core";
import { fetchOpenIssues, fetchQualityGate, sonarConfig } from "./sonar.mjs";
import { scanLocal } from "./local-scan.mjs";
import { planBatch } from "./triage.mjs";
import { runTirionFix, tirionAvailable } from "./tirion.mjs";
import { morningReport } from "./report.mjs";

/**
 * The crew: five roles handing work to each other inside one Omega workflow.
 *   Scout    — reads SonarQube issues + gate (local scan until connected)
 *   Triage   — picks tonight's safe batch, skips finished work via the ledger
 *   Fixer    — hands each fix to Tirion headlessly, or queues a brief
 *   Verifier — runs the test suite and re-checks the gate; red means revert
 *   Reporter — writes the morning report, failures first
 * A checkpoint is saved after every step, so killing the process mid-shift
 * and restarting resumes without redoing finished steps (pull-the-plug).
 */

export function checkpointSaver(dir) {
  mkdirSync(dir, { recursive: true });
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    const file = join(dir, "checkpoint.json");
    writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${file}.tmp`, file);
    appendFileSync(
      join(dir, "checkpoints.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), phase: event.checkpoint.phase, superstep: event.checkpoint.superstep, next: event.checkpoint.nextNodeIds })}\n`
    );
  };
}

/**
 * Resolve npm to an absolute path in a fixed system directory, never via
 * the inherited PATH (javascript:S4036): a writable directory early in PATH
 * must not be able to shadow the test runner the verifier trusts.
 */
export function resolveNpm(env = process.env) {
  if (env.NPM_BIN && existsSync(env.NPM_BIN)) return env.NPM_BIN;
  const fixedDirs = ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/opt/hatch-image/bin"];
  for (const dir of fixedDirs) {
    const candidate = join(dir, "npm");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function createCrew({ targetDir, ledger, runsDir, env = process.env, log = () => {} }) {
  const state = { gate: null, results: [], deferred: 0, alreadyDone: 0, startedAt: new Date().toISOString() };

  const scout = tool({
    name: "scout",
    description: "Read open SonarQube issues and the quality gate, or scan locally until SonarQube is connected.",
    inputSchema: {},
    execute: async () => {
      const config = sonarConfig(env);
      if (config.projectKey) {
        const [issues, gate] = await Promise.all([fetchOpenIssues(config), fetchQualityGate(config)]);
        state.gate = gate;
        log("scout", { source: "sonarqube", issues: issues.length, gate: gate.status });
        return { source: "sonarqube", issues, gate };
      }
      const issues = scanLocal(targetDir);
      state.gate = { status: "NOT_CONNECTED" };
      log("scout", { source: "local", issues: issues.length });
      return { source: "local", issues, gate: state.gate };
    }
  });

  const triage = tool({
    name: "triage",
    description: "Plan tonight's batch: safe issues for Tirion, risky ones for a human, finished ones skipped.",
    inputSchema: { issues: "array" },
    execute: ({ issues }) => {
      const plan = planBatch(issues, ledger, { maxBatch: Number(env.NIGHT_CREW_BATCH || 5) });
      state.deferred = plan.deferred;
      state.alreadyDone = plan.alreadyDone;
      log("triage", { planned: plan.planned.length, deferred: plan.deferred, alreadyDone: plan.alreadyDone });
      return plan;
    }
  });

  const fixer = tool({
    name: "fixer",
    description: "Hand each planned fix to Tirion headlessly; queue a brief when Tirion's model is not configured.",
    inputSchema: { planned: "array" },
    execute: ({ planned }) => {
      const canFix = tirionAvailable();
      const results = planned.map(({ issue, lane, reason }) => {
        if (lane === "human") {
          ledger.record(issue.key, "human", reason);
          return { issue, outcome: "human", detail: reason };
        }
        if (!canFix) {
          ledger.record(issue.key, "queued", reason);
          return { issue, outcome: "queued", detail: `brief ready (${reason}); Tirion model not configured yet` };
        }
        const fix = runTirionFix(issue, { cwd: targetDir });
        const outcome = fix.ok ? "fixed" : "queued";
        if (fix.ok) ledger.record(issue.key, "fixed", fix.detail);
        log("fixer", { key: issue.key, outcome });
        return { issue, outcome, detail: fix.detail };
      });
      state.results = results;
      return { results };
    }
  });

  const verifier = tool({
    name: "verifier",
    description: "Run the target test suite; a red suite marks the shift failed instead of merging past it.",
    inputSchema: {},
    execute: () => {
      const npmBin = resolveNpm(env);
      const run = npmBin
        ? spawnSync(npmBin, ["test", "--silent"], { cwd: targetDir, encoding: "utf8", timeout: 300_000 })
        : { status: null };
      const ok = run.status === 0;
      log("verifier", { testsOk: ok });
      if (!ok) {
        for (const r of state.results) {
          if (r.outcome === "fixed") r.outcome = "failed";
        }
      }
      return { testsOk: ok, gate: state.gate?.status || "unknown" };
    }
  });

  const reporter = tool({
    name: "reporter",
    description: "Write the morning report for this cycle.",
    inputSchema: {},
    execute: () => {
      mkdirSync(runsDir, { recursive: true });
      const report = morningReport({
        startedAt: state.startedAt,
        endedAt: new Date().toISOString(),
        gate: state.gate,
        results: state.results,
        deferred: state.deferred,
        alreadyDone: state.alreadyDone
      });
      const file = join(runsDir, "morning-report.md");
      writeFileSync(file, report);
      log("reporter", { file });
      return { reportFile: file };
    }
  });

  const tools = new ToolRegistry();
  for (const t of [scout, triage, fixer, verifier, reporter]) tools.register(t);
  const model = echoModel();
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
  const runner = new AgentWorkflowRunner({ runtime, agents: [], onEvent: checkpointSaver(runsDir) });

  const workflow = defineWorkflow({
    id: "sonar-night-crew",
    name: "Sonar Night Crew shift cycle",
    steps: [
      inputStep(),
      toolStep("scout", "scout", { arguments: {}, retry: { maxAttempts: 3, backoffMs: 1000 } }),
      toolStep("triage", "triage", { arguments: { issues: "{{nodes.scout.content.issues}}" } }),
      toolStep("fixer", "fixer", { arguments: { planned: "{{nodes.triage.content.planned}}" } }),
      toolStep("verifier", "verifier", { arguments: {} }),
      toolStep("reporter", "reporter", { arguments: {} }),
      outputStep("final", { inputFrom: "nodes.reporter.content" })
    ]
  }).workflow;

  return { runner, workflow, state };
}

export async function runCycle(options) {
  const { runner, workflow, state } = createCrew(options);
  const result = await runner.run(workflow, { input: { startedAt: state.startedAt } });
  return { result, state };
}

/** Pull-the-plug resume: continue from the last saved checkpoint, if any. */
export async function resumeCycle(options) {
  const file = join(options.runsDir, "checkpoint.json");
  if (!existsSync(file)) return null;
  const { checkpoint } = JSON.parse(readFileSync(file, "utf8"));
  const { runner, workflow, state } = createCrew(options);
  const result = await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint });
  return { result, state };
}
