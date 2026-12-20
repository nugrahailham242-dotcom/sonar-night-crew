/**
 * Triage: decide what the crew may hand to Tirion tonight, what waits for a
 * human, and what is skipped. Conservative by design — a wrong auto-fix at
 * 3 AM costs more trust than a short morning report.
 */

// Rules whose fixes are mechanical and local. Everything else needs a human
// or a stronger model than the night shift should trust unattended.
export const SAFE_RULES = new Set([
  "javascript:S1128", // unused import
  "javascript:S1481", // unused local variable
  "javascript:S1854", // dead store
  "javascript:S3626", // redundant jump
  "javascript:S2699", // test without assertions (flag only, still queued)
  "typescript:S1128",
  "typescript:S1481",
  "typescript:S1854"
]);

const SEVERITY_RANK = { BLOCKER: 0, CRITICAL: 1, MAJOR: 2, MINOR: 3, INFO: 4 };

export function classify(issue) {
  if (issue.type === "VULNERABILITY" || issue.severity === "BLOCKER") {
    return { lane: "human", reason: "security/blocker issues are never auto-fixed overnight" };
  }
  if (SAFE_RULES.has(issue.rule)) {
    return { lane: "tirion", reason: `allowlisted mechanical rule ${issue.rule}` };
  }
  if (issue.severity === "INFO" || issue.severity === "MINOR") {
    return { lane: "tirion", reason: "low severity, small blast radius" };
  }
  return { lane: "human", reason: `${issue.severity} ${issue.type} needs a human decision` };
}

/** Sort by severity, drop issues the ledger already finished, cap the batch. */
export function planBatch(issues, ledger, { maxBatch = 5 } = {}) {
  const sorted = [...issues].sort(
    (a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9)
  );
  const fresh = sorted.filter((issue) => !ledger.isDone(issue.key));
  const planned = fresh.slice(0, maxBatch).map((issue) => ({ issue, ...classify(issue) }));
  return { planned, deferred: Math.max(0, fresh.length - planned.length), alreadyDone: issues.length - fresh.length };
}
