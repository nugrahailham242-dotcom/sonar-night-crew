import { spawnSync } from "node:child_process";

/**
 * Tirion worker adapter.
 *
 * Every code change the crew makes goes through Tirion headlessly
 * (`tirion --prompt ...`), per the hackathon's "best" integration tier:
 * Omega agents hand each fix to Tirion and nothing is merged until the
 * SonarQube quality gate passes. When Tirion or its model is not configured,
 * the fix is queued as a brief instead of being faked.
 */

export function tirionPrompt(issue) {
  const where = issue.line ? `${issue.component}:${issue.line}` : issue.component;
  return [
    `Fix exactly one SonarQube issue and nothing else.`,
    `Rule: ${issue.rule} (${issue.severity} ${issue.type})`,
    `Location: ${where}`,
    `Message: ${issue.message}`,
    `Make the smallest change that resolves it, keep behaviour identical,`,
    `run the test suite, and stop if tests fail. Do not touch other files.`
  ].join("\n");
}

export function tirionAvailable({ spawnImpl = spawnSync, bin = process.env.TIRION_BIN || "tirion", env = process.env } = {}) {
  // A Tirion binary without a configured model would stall headless runs, so
  // the crew only hands it work after a human smoke test sets this flag.
  if (env.TIRION_MODEL_READY !== "1") return false;
  const run = spawnImpl(bin, ["--version"], { encoding: "utf8", timeout: 15_000 });
  return run.status === 0;
}

/** Snapshot of uncommitted changes, used to prove Tirion actually edited code. */
export function worktreeSnapshot(cwd, spawnImpl = spawnSync) {
  const run = spawnImpl("git", ["status", "--porcelain"], { cwd, encoding: "utf8", timeout: 30_000 });
  return run.status === 0 ? `${run.stdout || ""}` : null;
}

export function runTirionFix(
  issue,
  {
    cwd,
    spawnImpl = spawnSync,
    bin = process.env.TIRION_BIN || "tirion",
    // Local models are slow: a first headless prompt can take ~8 minutes on a
    // small CPU before any tool runs, so the default budget is generous.
    timeoutMs = Number(process.env.TIRION_TIMEOUT_MS || 1_800_000),
    snapshotImpl = worktreeSnapshot
  } = {}
) {
  const before = snapshotImpl(cwd, spawnImpl);
  const run = spawnImpl(bin, ["--prompt", tirionPrompt(issue)], {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs
  });
  if (run.error) return { ok: false, queued: true, detail: `tirion not runnable: ${run.error.code || run.error.message}` };
  if (run.status !== 0) {
    const tail = `${run.stderr || run.stdout || ""}`.trim().split("\n").slice(-3).join(" ");
    return { ok: false, queued: true, detail: `tirion exited ${run.status}: ${tail}` };
  }
  // Exit 0 is not proof of a fix: a weak local model can answer without
  // touching any file. Only a changed worktree counts as fixed.
  const after = snapshotImpl(cwd, spawnImpl);
  if (before !== null && after === before) {
    return { ok: false, queued: true, detail: "tirion exited 0 but changed no files; brief stays queued" };
  }
  return { ok: true, queued: false, detail: `${run.stdout || ""}`.trim().split("\n").slice(-3).join(" ") };
}
