import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The crew's memory: which issues were already handled, so a restart (or the
 * next night) never redoes finished work. Written atomically via tmp+rename
 * so a kill mid-write leaves the previous ledger intact.
 */
export class Ledger {
  constructor(path) {
    this.path = path;
    this.entries = {};
    if (existsSync(path)) {
      try {
        this.entries = JSON.parse(readFileSync(path, "utf8")).entries || {};
      } catch {
        this.entries = {};
      }
    }
  }

  isDone(key) {
    const entry = this.entries[key];
    return Boolean(entry && (["fixed", "human", "skipped", "queued"].includes(entry.outcome)));
  }

  record(key, outcome, detail = "") {
    this.entries[key] = { outcome, detail, at: new Date().toISOString() };
    this.save();
  }

  save() {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ entries: this.entries }, null, 2)}\n`);
    renameSync(tmp, this.path);
  }

  /** When Tirion's model becomes ready, queued briefs deserve a real attempt. */
  clearQueued() {
    for (const [key, entry] of Object.entries(this.entries)) {
      if (entry.outcome === "queued") delete this.entries[key];
    }
    this.save();
  }

  summary() {
    const counts = {};
    for (const entry of Object.values(this.entries)) {
      counts[entry.outcome] = (counts[entry.outcome] || 0) + 1;
    }
    return counts;
  }
}
