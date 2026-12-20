import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Local fallback scout, used only until the SonarQube project is connected.
 * Finds the same class of boring debt SonarQube would flag, clearly labelled
 * as local findings so the morning report never overclaims.
 */
const PATTERNS = [
  { rule: "local:todo", severity: "MINOR", type: "CODE_SMELL", re: /\b(TODO|FIXME)\b[: ]?(.*)/ },
  { rule: "local:console-log", severity: "MINOR", type: "CODE_SMELL", re: /console\.log\(/ }
];
const SKIP_DIRS = new Set(["node_modules", ".git", "runs", "dist", "coverage"]);

export function scanLocal(root, { maxFiles = 500 } = {}) {
  const issues = [];
  let seen = 0;
  const walk = (dir) => {
    if (seen > maxFiles) return;
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(mjs|js|ts|tsx|jsx)$/.test(name)) {
        seen += 1;
        const lines = readFileSync(path, "utf8").split("\n");
        lines.forEach((text, i) => {
          for (const p of PATTERNS) {
            const match = p.re.exec(text);
            if (match) {
              issues.push({
                key: `${p.rule}:${relative(root, path)}:${i + 1}`,
                rule: p.rule,
                severity: p.severity,
                type: p.type,
                component: relative(root, path),
                line: i + 1,
                message: match[0].slice(0, 120),
                effort: "",
                status: "OPEN",
                source: "local"
              });
            }
          }
        });
      }
    }
  };
  walk(root);
  return issues;
}
