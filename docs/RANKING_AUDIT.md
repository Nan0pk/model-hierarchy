# Ranking quality audit — 2026-11-03

## What was broken

The input revision published one model (`glm 5.3 flash`) as T1 at G=55.7 with a 55.7–55.7
interval. That was a pipeline artifact, not evidence it was the strongest current model.

| Failure | Effect | Repair |
|---|---|---|
| Fresh OpenRouter top-ten roster used as a mandatory allowlist | Deleted frontier variants and every model outside the scraped popularity list before eligibility | No usage gate. Source-native union of rosters; complete composite evidence roster retained. |
| Usage carried 10% of the capability score | Popular/cheap/routed models could beat more capable models for unrelated reasons | Usage context-only; composite human preference is Arena alone at 0.35. |
| Archived/manual 2025-era capability registry was the only ranking route | Current models with real public evaluations disappeared because legacy slots were absent | Native AA v5.0, LiveBench 2.0, Arena and Terminal-Bench 4.0 views; no silent metric-version substitution. |
| One-model normalization and bootstrap | Artificial point score, zero-width interval, and T1 without competitors | Minimum cohort, per-benchmark comparator, and whole-domain publication gates. |
| AA optional/off; new LiveBench intentionally blocked with no alternative view | Two major current model rosters invisible | Separate source views, not double-counted components of the old composite. |
| Split Terminal-Bench alias counted and jittered twice | Inflated eligibility and understated dependence | Count distinct underlying measurements; shared perturbation for aliases. |
| Two tied bootstrap distributions produced zero win probabilities both ways | False two-sided significance | Half-credit ties; identical distributions produce q=1. |
| Disjoint intervals bypassed the BH tier adjustment | Tier boundaries could violate the stated multiplicity policy | Tier separation only through the adjusted directional evidence. |
| Manual CSV replaced whole benchmark; newest date applied to all rows | Lost coverage and stale-data laundering | Row union with per-observation date/source/notes/CI. |
| Arena raw mirror/first-row fallback | Different score semantics or truncated cohort could masquerade as complete style control | Complete canonical dataset only; explicit failures. |
| Dashboard's default personal score omitted coverage penalty and differed from published G | Displayed order was not even the published methodology | Remove misleading slider ranking; source-native raw ranks, evidence details, and honest composite audit. |
| No durable refresh-health report; generated timestamp looked like freshness | Failures and old data were hard to see | Persist per-board refresh attempts; retain dated last-good snapshots; browser recalculates age. |

## Primary-source comparison

See the [dated evidence record](../data/evidence/2026-11-03/README.md) for all source URLs,
version checks, capture scope, and limitations. No secondary blog's model list or score is
used as a benchmark input.

The initial native publication contains **565 scored source entries**, not 565 distinct model
families: 91 Artificial Analysis configurations, 419 Arena configurations, 32 LiveBench rows,
and 23 Terminal-Bench model+agent systems. Settings remain distinct. Source names and raw scores
are preserved. The static dashboard defaults to AA's current-model view, with other evaluators
one click away. It does not claim all Arena's historical entries are new releases.

After removing the usage gate, the retained composite data has 529 named evidence entries and
31 models with enough comparable legacy measurements. **Math and agentic are entirely missing**,
so a comprehensive composite remains withheld rather than advertising those 31 as the current
frontier. This is not solved by reducing eligibility until a desired winner appears.

## Operational limits

Initial new tables are explicitly labeled manual public-table transcriptions and have unknown
evaluation dates. They are useful, auditable source observations, not a claim that the new HTTP
adapters have completed an unattended production refresh. Subsequent adapter outcomes are
recorded in `data/leaderboards/fetch_status.json` and displayed per board. Version/header guards,
last-good retention, minimum roster sizes, and regression tests protect the publication if a
source becomes blocked, client-rendered, or changes its evaluation suite.

### Sandbox HTTP verification

The native automatic adapters were exercised with a short timeout in this environment on
2026-11-03. All four direct HTTP fetches failed with `SSLError`; no new observations were
published from those attempts. The actual outcomes are recorded in
`data/leaderboards/fetch_status.json`. The primary pages used for the dated transcriptions
were accessible through the research page-retrieval tools. This is why the initial imports
are labeled manual source-table transcriptions rather than a successful unattended refresh.
Do not disable TLS verification to make a fetch appear successful. Recheck in the scheduled
runner; until it succeeds the dashboard explicitly retains and labels the audited snapshots.


## Source review on 2026-12-20

- [Artificial Analysis methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)
  identifies v5.1 as current. Its nine evaluations include FrontierPhysics and
  Terminal-Bench-Science. Archive v5.0.2 separately. The [model table](https://artificialanalysis.ai/leaderboards/models)
  returned 94 scored configurations spanning 3?62 on the existing 0?100 scale.
  Creator, context, cost per task and output speed still use the same fields.
- The LiveBench 2.0 app selected 20261216. Its [score file](https://livebench.ai/data/20261216/table.csv)
  and [cost file](https://livebench.ai/data/20261216/cost.csv) agree on all 34 distinct
  model IDs. The seven suites and weights are unchanged. Only this release's exact
  scored roster can replace 46 entries below the 80% guard. Reproduce the digest
  with hierarchy.boards.digest on the sorted parsed model names. Shorter lists
  for this release fail even after migration. Freshness still uses December 16.
- [Arena](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) returned 431
  overall rows for December 18. Ranks 112 and 117 both name Qwen3.8-27B on the same
  page, with 563 and 41,080 votes respectively. No stable identifier distinguishes
  them. Exclude both from native and composite rankings, retaining ratings, intervals,
  votes and ranks in the warning. Never merge votes or pick a winner by row order.
  A single corrected row passes normally. Changed conflicts require another review.

## Source review on 2026-12-25

- [Artificial Analysis methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)
  identifies v5.1.1 as current, with the same nine evaluations. Its
  [changelog](https://artificialanalysis.ai/changelog) (23 December) lists two changes:
  Terminal-Bench 4.1 and Terminal-Bench-Science move to mini-swe-agent 3.1.0 with context
  compaction, and FrontierPhysics grading now includes runs that reach the 20-hour limit during
  a tool call. Archive v5.1 separately. The model table returned 100 scored configurations
  spanning 3-65 on the existing 0-100 scale.
- [Arena](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) still lists
  Qwen3.8-27B twice in its December 24 release: ranks 115 and 121, with 559 and 40,955 votes.
  Organization, license and every other identifying field are equal, so nothing distinguishes
  them. Exclude both, as on December 20. Arena recomputes these figures in each release, so
  expect this review to be needed again until the source removes one row.
