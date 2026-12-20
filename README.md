# Sonar Night Crew

A small team of AI agents that works the SonarQube tech-debt queue overnight,
built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift)
(Sonar × Future AGI, 17–23 Dec 2026).

**Built with Tirion, run on Omega.** Every code change is handed to
[Tirion](https://tirioncode.com) headlessly (`tirion --prompt ...`), and
nothing is merged until the SonarQube quality gate passes. The crew itself
runs as a checkpointed [Omega](https://github.com/future-agi/omega) workflow,
so killing the process mid-shift and restarting resumes from the last saved
step without redoing finished work.

## The crew

| Role | Job |
| --- | --- |
| Scout | Reads open SonarQube issues + the main-branch quality gate (local scan until SonarQube is connected, clearly labelled) |
| Triage | Picks tonight's safe batch; blockers/vulnerabilities always go to a human; finished issues are skipped via the ledger |
| Fixer | Hands each fix to Tirion with a one-issue prompt; queues a brief instead of faking it when Tirion's model is not configured |
| Verifier | Runs the target test suite; a red suite marks fixes failed rather than merging past it |
| Reporter | Writes `runs/morning-report.md` — fixed, queued, human-needed, and failed, honestly |

## Run it

Requires Node.js 22.18+.

```sh
npm install
cp .env.example .env   # fill in your SonarQube project key + token
npm run scan           # one shift cycle
npm run night          # unattended 6-hour shift (cycles every 15 min)
node src/cli.mjs night --hours=0.1 --interval-min=1   # short demo shift
node src/cli.mjs resume                               # pull-the-plug resume
npm test
```

Set `TIRION_MODEL_READY=1` only after `tirion --prompt "say ok"` works with
your model (API key, Copilot/Codex sign-in, or a free local model via Ollama).
Until then the crew triages and queues fix briefs — it never pretends a fix
happened.

## How the pieces map to the hackathon

- **Tirion** writes every fix; the crew's prompts are in `src/tirion.mjs`.
- **Omega** (`@future-agi/omega-core`) runs the crew as a durable workflow
  with a checkpoint after every step (`src/crew.mjs`, cookbook recipes 39/41/52).
- **SonarQube Cloud** is both the crew's work queue and its merge gate
  (`src/sonar.mjs`, `.github/workflows/sonar.yml`). The gate is never weakened.
- **6-hour run**: `npm run night` logs timestamped JSONL to `runs/`.
- **Pull-the-plug**: kill the process mid-shift, run `node src/cli.mjs resume`;
  the ledger (`runs/ledger.json`) guarantees finished issues are not repeated.
- **Morning report**: `runs/morning-report.md` after every cycle.

## Tools used

Tirion (main coding tool), Omega, SonarQube Cloud. Other AI assistance used
during development is disclosed here per hackathon rules: Muse (planning,
scaffolding, and review alongside Tirion).

## License

MIT
