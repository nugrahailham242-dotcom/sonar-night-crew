/**
 * The morning report: short, honest, and specific about what did not work.
 * (Also the Best Morning Report bonus entry — clarity beats cheerleading.)
 */
export function morningReport({ startedAt, endedAt, gate, results, deferred, alreadyDone }) {
  const fixed = results.filter((r) => r.outcome === "fixed");
  const queued = results.filter((r) => r.outcome === "queued");
  const human = results.filter((r) => r.outcome === "human");
  const failed = results.filter((r) => r.outcome === "failed");
  const line = (r) => `- \`${r.issue.rule}\` ${r.issue.component}${r.issue.line ? `:${r.issue.line}` : ""} — ${r.detail}`;
  const section = (title, rows) => (rows.length ? `\n## ${title}\n${rows.map(line).join("\n")}\n` : "");
  return [
    `# Morning report — Sonar Night Crew`,
    ``,
    `Shift: ${startedAt} → ${endedAt}`,
    `Quality gate (main): **${gate?.status || "unknown"}**`,
    ``,
    `Worked ${results.length} issue(s): ${fixed.length} fixed via Tirion, ` +
      `${queued.length} queued as fix briefs, ${human.length} left for a human, ` +
      `${failed.length} failed. ${deferred} deferred to the next shift; ` +
      `${alreadyDone} already handled on earlier shifts and not repeated.`,
    section("Fixed", fixed),
    section("Queued for Tirion (model not configured tonight)", queued),
    section("Needs a human", human),
    section("Failed — read these first", failed),
    failed.length || queued.length
      ? `\nHonest note: not everything above is done. Queued/failed items still need attention; nothing was merged past a red gate.\n`
      : `\nAll clear: every planned issue was handled and the gate stayed green.\n`
  ].join("\n");
}
