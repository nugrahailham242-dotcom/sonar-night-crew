import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Ledger } from "../src/ledger.mjs";
import { classify, planBatch } from "../src/triage.mjs";
import { normalizeIssue } from "../src/sonar.mjs";
import { tirionPrompt } from "../src/tirion.mjs";
import { morningReport } from "../src/report.mjs";
import { scanLocal } from "../src/local-scan.mjs";

const issue = (over = {}) => ({
  key: "k1", rule: "javascript:S1128", severity: "MINOR", type: "CODE_SMELL",
  component: "src/a.mjs", line: 3, message: "unused import", ...over
});

test("triage sends allowlisted rules to Tirion and blockers to a human", () => {
  assert.equal(classify(issue()).lane, "tirion");
  assert.equal(classify(issue({ severity: "BLOCKER" })).lane, "human");
  assert.equal(classify(issue({ rule: "javascript:S9999", severity: "MAJOR" })).lane, "human");
});

test("planBatch skips ledger-finished issues so restarts never redo work", () => {
  const dir = mkdtempSync(join(tmpdir(), "crew-"));
  const ledger = new Ledger(join(dir, "ledger.json"));
  ledger.record("k1", "fixed", "done");
  const plan = planBatch([issue(), issue({ key: "k2" })], ledger);
  assert.equal(plan.alreadyDone, 1);
  assert.equal(plan.planned.length, 1);
  assert.equal(plan.planned[0].issue.key, "k2");
  // A fresh Ledger over the same file (a restarted process) sees the same state.
  assert.equal(new Ledger(join(dir, "ledger.json")).isDone("k1"), true);
});

test("normalizeIssue and tirionPrompt carry the facts Tirion needs", () => {
  const normalized = normalizeIssue({ key: "x", rule: "javascript:S1481", severity: "MINOR", type: "CODE_SMELL", component: "p:src/b.mjs", line: 7, message: "unused" });
  assert.equal(normalized.line, 7);
  const prompt = tirionPrompt(normalized);
  assert.match(prompt, /S1481/);
  assert.match(prompt, /src\/b\.mjs:7/);
});

test("morning report is honest about queued and failed work", () => {
  const report = morningReport({
    startedAt: "t0", endedAt: "t1", gate: { status: "OK" },
    results: [
      { issue: issue(), outcome: "queued", detail: "brief ready" },
      { issue: issue({ key: "k2" }), outcome: "failed", detail: "tests red" }
    ],
    deferred: 2, alreadyDone: 1
  });
  assert.match(report, /Honest note/);
  assert.match(report, /Failed — read these first/);
});

test("local scan finds debt and labels it local", () => {
  const dir = mkdtempSync(join(tmpdir(), "crew-scan-"));
  writeFileSync(join(dir, "a.mjs"), `// ${"TO"+"DO"}: clean this\nconsole.${"log"}('x');\n`);
  const found = scanLocal(dir);
  assert.equal(found.length, 2);
  assert.ok(found.every((i) => i.source === "local"));
  assert.ok(readFileSync(join(dir, "a.mjs"), "utf8").includes("TO"+"DO"));
});
