/**
 * Shift-log summary: condenses the timestamped JSONL log of an unattended
 * shift into the numbers the morning report (and the 6-hour run proof)
 * actually need — how long it ran, how many cycles finished, and what the
 * crew spent its steps on.
 */

export function summarizeShiftLog(entries) {
  const steps = {};
  let cycles = 0;
  for (const entry of entries) {
    steps[entry.step] = (steps[entry.step] || 0) + 1;
    if (entry.step === "cycle-end") cycles += 1;
  }
  const startedAt = entries.length ? entries[0].at : null;
  const endedAt = entries.length ? entries[entries.length - 1].at : null;
  const durationMinutes =
    entries.length < 2 ? 0 : (Date.parse(endedAt) - Date.parse(startedAt)) / 60_000;
  return { entries: entries.length, cycles, startedAt, endedAt, durationMinutes, steps };
}

/** Parse JSONL text into entries, skipping blank or malformed lines. */
export function parseShiftLog(text) {
  const entries = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A kill mid-write can leave a torn last line; the rest still counts.
    }
  }
  return entries;
}
