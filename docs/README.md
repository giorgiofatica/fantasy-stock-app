# Documentation index

Start with **[STATUS.md](STATUS.md)**: what's deployed, what's open, and the critical path.
Repo conventions and hard-won operational rules are in the root [`CLAUDE.md`](../CLAUDE.md).

| Folder / file | What it holds | Kept current? |
|---|---|---|
| [`STATUS.md`](STATUS.md) | Prod ledger, workstream status, open defects, critical path, branches | **Yes — update every session that changes prod** |
| [`PROGRESS.md`](PROGRESS.md) | Dated log of what shipped, what was decided and what is next, newest first. Not the source of truth: every fact also lives in `STATUS.md`, a plan or `PRODUCT_RULES.md` | **Yes: the Recorder, after each landing** |
| [`PRODUCT_RULES.md`](PRODUCT_RULES.md) | **Giorgio's product decisions**, by area, with his words verbatim | **Yes: add each rule the moment it's decided** |
| [`CODE_REVIEW_PIPELINE.md`](CODE_REVIEW_PIPELINE.md) | CI and independent review of every pull request: what the checks run, when and how Copilot reviews, the fix loop (Auto-fix, two tries), owner settings, cost, and the #516 pilot | **Yes: updated whenever the workflow changes** |
| [`plans/`](plans/) | Plans for new features, written by the Planner with Giorgio before building; the flow, roles and template are in its README | Yes: one file per plan, status kept current |
| [`research/`](research/) | The Researcher's findings, one file per question, sourced and dated; the brief and template are in its README | Point-in-time records; a finding is dated, not kept current |
| [`decisions/`](decisions/) | Accepted decision records (DR-001: in-house simulated trading) | Yes — append new DRs, never rewrite accepted ones |
| [`architecture/`](architecture/) | Generated architecture map (`architecture.json`/`.html` — **never hand-edit**), hand-written `annotations.json`, prod `db-snapshot.json` + its capture SQL, map schema | Regenerate with `node scripts/gen-architecture.mjs`; re-capture the snapshot after grant/RLS/cron changes |
| [`migrations/`](migrations/) | Specs + reports for the Supabase API-key migration (`MIGRATION_PHASE_*`, `MIGRATION_STATUS.md`), RLS hardening (`RLS_HARDENING_SPEC.md`), the simulator migration (`SIMULATOR_MIGRATION_SPEC.md`, `simulator-recon.md`), and staged-not-applied SQL (`STAGED_*.sql`) | Status files yes; phase specs/reports are point-in-time records. Paths are referenced from migration comments — don't rename |
| [`design/`](design/) | UI/UX program charter (`UI-UX-PROGRAM.md` — roles, phases, UI worker contract), mobile UI overhaul spec (`STOCKPILE_UI_OVERHAUL.md`), landing-page spec, brand assets, visual references (`REFERENCES.md`) and their studied DNA (`design.md`; adopt/adapt/skip of Hallmark in `reviews/hallmark-notes.md`) | Yes |
| [`fixes/`](fixes/) | Post-mortems of production incidents | Append-only |
| [`security/`](security/) | Security reviews and runbooks (`REMAINING-SECURITY-WORK.md`, `DEPLOY-RUNBOOK.md`), the SQL effect tests that prove a lockdown, and point-in-time security reads such as the Claude Data connector read (2026-11-10) | Security reads are dated records; effect tests are re-runnable |
| [`audits/`](audits/) | Point-in-time audits from reading code: the week-window audit (2026-09-30) and the market-data dependency audit (2026-11-13: what we fetch, who sees it, what we keep); a findings file is not a plan | Dated records; findings are not kept current |
| [`testing/`](testing/) | Season simulation harness guide, testing roadmap, and running the mobile app in the iOS Simulator (`MOBILE_SIMULATOR.md`); the league simulator's rubric (`RUBRIC.md`) and the Test Lead's standing brief (`TEST_LEAD.md`, on `main` since #772, 2026-12-23) | Yes |
| [`assets/`](assets/) | Screenshots used by the root README | — |
| [`history/`](history/) | Superseded plans, old session logs, completed handoffs | **No — archive, read for context only** |

## The Recorder

The **Recorder** keeps this folder's record current, so "where are we?" has one written
answer. It is the single writer of [`STATUS.md`](STATUS.md), [`PROGRESS.md`](PROGRESS.md),
this index, the folder READMEs, each plan's Status line, and the repo mirror of the
phone-pass checklist. Roles are in [`plans/README.md`](plans/README.md).

- **What feeds it.** The Orchestrator sends a note for every merge, push, deploy and build;
  the Planner for every ruling and plan hand-off; the Design Lead for every gate verdict. It
  checks each note against `git log` and `gh pr list`, and sweeps `main` for anything nobody
  reported.
- **Evidence, or it says so.** `CLAUDE.md`: verify the effect, not the status. A line that
  says "live" or "deployed" cites its evidence: the Orchestrator's verified-by-query note, or
  the `supabase_migrations.schema_migrations` row. Without that it writes "merged, not
  confirmed live". Merged is not deployed, and a command's own output is not proof.
- **Builds by commit.** A build is recorded as version (build), commit and fingerprint from
  `eas build:list`, never as "the build finished". On 2026-11-10 "build 13" was assumed to
  carry the day's fixes; it was built before they merged, and the right build was 14.
- **Scope of a claim matches its evidence.** "The Friday job ran" is not "scoring works". It
  writes what was checked and what was not.
- **`STATUS.md` is now; `PROGRESS.md` is the diary.** No fact lives only in the diary.
- **What it never does.** Decide anything. Change a ruling in `PRODUCT_RULES.md` (the Planner
  records Giorgio's words the day he says them; the Recorder checks they landed and flags a
  gap). Edit `CLAUDE.md`, `.claude/`, generated files (`architecture.json`, `architecture.html`),
  applied migrations, or `history/`. Write app code. Use the web. Push, open PRs, merge, or
  touch prod: it commits on `docs/record-<date>`, hands the SHA to the Orchestrator, and goes
  back to its home branch.
- **When prod facts need a human.** Some facts only Giorgio can fetch (the `db-snapshot.json`
  refresh after a grant, RLS or cron change). The Recorder prepares the exact ask and records
  the result; it does not run it.

## Tests at a glance

The first block is what CI runs on every pull request ([`CODE_REVIEW_PIPELINE.md`](CODE_REVIEW_PIPELINE.md) is the source for it, and for the rest of this section). The second block is not in CI.

| Check | Command (repo root) | In CI job |
|---|---|---|
| Edge-function tests and the PGlite suites that run the real migrations | `deno test --frozen --allow-read --allow-env supabase/` | Backend |
| Architecture map matches the code | `node scripts/gen-architecture.mjs --check` | Backend |
| Edge functions type-check, no new errors | `node scripts/ci-ratchet.mjs edge-typecheck` | Backend |
| Mobile lint | `(cd apps/mobile && npm run lint)` | Mobile |
| Mobile type-check | `(cd apps/mobile && npx tsc --noEmit)` | Mobile |
| Generated source manifest is current | `(cd apps/mobile && node tests-deno/gen-source-manifest.mjs --check)` | Mobile |
| Mobile logic, copy and layout tests | `(cd apps/mobile/tests-deno && deno test --frozen --allow-read --allow-env --allow-sys --allow-run .)` | Mobile |
| Web lint, no new errors | `node scripts/ci-ratchet.mjs web-lint` | Web |
| Web tests, type-check, build | `npm run test`, `typecheck`, `build`, each with `--workspace=apps/web` | Web |

"All checks" is the one name that fails unless every job above succeeded. Local trap: Deno writes into the root `node_modules`, after which the web tests fail with "Invalid Chai property"; delete it and run `npm ci` first (CI is not affected).

Not in CI:

| Suite | Command |
|---|---|
| Season simulation against a real project | `npm run test:simulation` — see [`testing/SEASON_SIMULATION_TEST.md`](testing/SEASON_SIMULATION_TEST.md) |
| Mobile app on the iOS Simulator (Expo Go SDK 54) | see [`testing/MOBILE_SIMULATOR.md`](testing/MOBILE_SIMULATOR.md) |
