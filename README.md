# Model Atlas · model-hierarchy

[![tests](https://github.com/Nan0pk/model-hierarchy/actions/workflows/tests.yml/badge.svg)](https://github.com/Nan0pk/model-hierarchy/actions/workflows/tests.yml)
[![daily refresh](https://github.com/Nan0pk/model-hierarchy/actions/workflows/daily.yml/badge.svg)](https://github.com/Nan0pk/model-hierarchy/actions/workflows/daily.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**AI model rankings with the evidence still attached.**

Explore original scores from **Artificial Analysis, Arena, LiveBench 2.0, and Terminal-Bench 4.1**.
Keep exact reasoning settings, benchmark versions, uncertainty when supplied, and source dates.
No popularity-based model exclusions. No fictional universal winner.

[**Open the dashboard →**](https://nan0pk.github.io/model-hierarchy/dashboard/) ·
[Methodology](METHODOLOGY.md) · [Ranking quality audit](docs/RANKING_AUDIT.md) ·
Atlas ranking [JSON](output/atlas.json) · [CSV](output/atlas.csv) ·
Subscriptions [JSON](output/subscriptions.json) · [CSV](output/subscriptions.csv) ·
Source boards [JSON](output/leaderboards.json) · [CSV](output/leaderboards.csv)

## What changed in v2

The previous pipeline filtered every source through OpenRouter's **ten visible usage leaders**.
It eliminated most of the model roster and crowned the only remaining eligible model with a
meaningless singleton T1. Usage is now neither an eligibility gate nor a capability score.

The dashboard opens on the **Atlas model hierarchy**. It takes each model’s median
tested score within each evaluator, converts that standing to a percentile among
the models at least two evaluators share, and
averages across at least two current evaluators. Because LiveBench's field is
stronger than Arena's or AA's, each board gets a fitted offset so a model that skipped
a harder board gains nothing from it; models on every board keep their plain average.
The ranking is also published as [`output/atlas.csv`](output/atlas.csv).
Above the table, three picks (top model, best under $1 per task, cheapest in the top 10)
and a **value map** of Atlas score against cost per task show the best-value frontier:
the models nothing else beats on both score and price. Select **Effort levels** to rank
exact reasoning configurations, or expand a row for its original measurements.
Terminal-Bench stays in its own model-plus-agent view.
The initial audited views contain 91 AA configurations, 419 Arena entries, 32 LiveBench models,
and 23 Terminal-Bench systems. These are source entries, not distinct model families. The
experimental geometric composite remains available but is withheld if its evidence is inadequate.
See [the audit](docs/RANKING_AUDIT.md) for scoring, freshness, identity, and statistical repairs.

## Run locally

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'

python -m hierarchy validate
python -m hierarchy aggregate  # offline: native boards + composite audit + README
python -m http.server 8000 --bind 0.0.0.0
# open /dashboard/
```

The dashboard is static and dependency-free at runtime. Search source rosters, switch evaluators,
filter creators or agent harnesses, sort task scores/costs, expand a row's evidence, and download
JSON/CSV. Search and sorting preserve source score ranks. Missing data is never a zero score.
The UI recalculates staleness even when daily refreshes stop.

## Refresh

```bash
python -m hierarchy run                   # best effort: fetch + publish + evidence audit
python -m hierarchy run --strict          # nonzero if any automatic source fails
python -m hierarchy fetch --allow-missing # fetch only; retain last-good snapshots on failure
python -m hierarchy boards                # publish native views only, offline
python -m hierarchy subscriptions         # join coding subscriptions to Atlas & native boards
```

[**Open the refresh workflow →**](https://github.com/Nan0pk/model-hierarchy/actions/workflows/daily.yml)
The workflow supports scheduled and manual runs. Select the branch you intend to publish; an
authenticated contributor must start it. The static dashboard's **Reload snapshot** button reloads
published files only; it does not claim to run GitHub Actions or carry credentials.

Adapters read the public source-owned tables and the official Arena dataset. They reject metric
version changes, invalid scores, duplicate identities, truncated rosters, and source date regression.
A failed refresh keeps the previous valid snapshot **without refreshing its dates**, records the
failure, and displays it in the dashboard. Native views never silently fall back to synthetic data.

The initial AA/LiveBench/Terminal-Bench snapshots are explicitly labeled public-table transcriptions
observed on 2026-11-03; they do **not** claim an evaluation date or a successful unattended scrape.
The retained Arena snapshot keeps its original source date. See the
[capture record](data/evidence/2026-11-03/README.md) for sources, scope, and checksums.

## Read the ranks correctly

- **Artificial Analysis:** current-model Intelligence Index **v5.1**; rounded raw scores, exact
  effort and fallback settings (including grouped release variants). Equal displayed scores share
  a rank. No invented CIs.
- **Arena:** official **style-controlled text / overall** roster, not raw text or agent
  rankings. Ambiguous entries are flagged and excluded; vote counts and source 95% intervals are retained.
- **LiveBench 2.0:** official release CSV/JSON feed with overall plus seven task suites and
  release dates, separate from the retired LiveBench metric.
- **Terminal-Bench 4.1:** **model + agent system** performance across all evaluated display
  configurations, with source-supplied 95% confidence margins. Different harnesses are not
  controlled comparisons of base models. Release dates are not evaluation dates.

Scores across these boards are **not interchangeable**. A recently observed board does not prove
public model availability, a recent model release, or a recent evaluation. Unknown dates are shown
as unknown, and stale snapshots remain clearly labeled reference data.

## Source-native leaderboards

<!-- leaderboard:start -->

Source-native rankings. **Scores from different boards are not interchangeable.**

### Artificial Analysis — Intelligence Index v5.1

[Source](https://artificialanalysis.ai/leaderboards/models) · 98 scored entries · published: not supplied · observed: 2026-12-23 · **available**

| Rank | Model / configuration | Score |
|---|---|---|
| 1 | Claude Opus 5.6 (Max, Default Fallback) | 65 |
| 2 | Claude Fable 5.2 (Max, Default Fallback) | 62 |
| 2 | Claude Opus 5.6 (Xhigh, Default Fallback) | 62 |
| 4 | Claude Opus 5.6 (High, Default Fallback) | 61 |
| 4 | GPT-6.3 Astra (Max) | 61 |
| 6 | Claude Fable 5.2 (Xhigh, Default Fallback) | 59 |
| 6 | Claude Opus 5.6 (Low, Default Fallback) | 59 |
| 6 | Claude Opus 5.6 (Medium, Default Fallback) | 59 |
| 6 | Claude Sonnet 5.6 (Max, Default Fallback) | 59 |
| 6 | GPT-6.3 Astra (Xhigh) | 59 |

Source-native Intelligence Index v5.1 (nine evaluations including FrontierPhysics and Terminal-Bench-Science), not a Model Atlas aggregate. Reasoning effort and fallback settings are distinct entries, including configurations collapsed under release groups on the source page. Public table scores are rounded integers; equal displayed scores share a rank here. No confidence intervals are published in this table. Cost per task is not API price per million tokens; a rounded $0.00 is not proof of free usage. The source's current-model view is not a guarantee of public availability.

> Evaluation/publication date not supplied by the table; observed date is retrieval only.

> Last refresh failed; retaining the last valid snapshot.

### Arena — Text · style-controlled · overall

[Source](https://arena.ai/leaderboard/text) · 429 scored entries · published: 2026-12-18 · observed: 2026-12-20 · **available**

| Rank | Model / configuration | Score |
|---|---|---|
| 1 | GPT-6.3 Astra (Max) | 1549.6 |
| 2 | Gemini 4 Carbon (High) | 1527.0 |
| 3 | Gemini 4 Argon (High) | 1522.7 |
| 4 | Gemini 4 Neon (xHigh) | 1513.5 |
| 5 | Muse Wonder (Max) | 1513.2 |
| 6 | Claude Fable 5.2 (Max) | 1506.6 |
| 7 | Claude Fable 5 (High) | 1503.9 |
| 8 | Claude Opus 5.5 (High) | 1503.7 |
| 9 | Claude Opus 4.6 (High) | 1502.9 |
| 10 | Claude Opus 4.7 (High) | 1501.3 |

Official text_style_control dataset, overall category only. Not the raw text, coding, or agent board. Includes historical models. Reviewed ambiguous identities are excluded with a warning. A recent board publication does not mean every model was recently released or re-evaluated. Source 95% intervals and vote counts are preserved; adjacent ranks are not claims of statistical separation.

> Excluded Qwen3.8-27B due to conflicting Arena results on 2026-12-18: rank 112, 1436.7242653196174 [1412.0448097435076, 1461.4037208957272] (563 votes) and rank 117, 1434.815483973895 [1430.5114804632651, 1439.1194874845248] (41080 votes).

> Last refresh failed; retaining the last valid snapshot.

### LiveBench — LiveBench 2.0

[Source](https://livebench.ai/) · 37 scored entries · published: 2026-12-16 · observed: 2026-12-23 · **available**

| Rank | Model / configuration | Score |
|---|---|---|
| 1 | Claude Opus 5.6 | 87.4 |
| 2 | Gemini 4 Neon | 85.7 |
| 3 | Claude Fable 5.2 (xhigh) | 85.1 |
| 4 | GPT-6.3 Astra | 85.0 |
| 5 | Claude Sonnet 5.6 | 82.8 |
| 6 | Claude Opus 5.5 | 82.3 |
| 7 | Gemini 4 Carbon | 82.2 |
| 8 | Gemini Helium | 80.9 |
| 9 | GPT-6.2 Sol | 80.0 |
| 10 | GPT-6.1 Terra | 76.9 |

LiveBench 2.0 official release feed, NOT the retired LiveBench overall benchmark. Overall is the source's weighted mean (Long Agentic ×2; Design and Coding ×1.5; other suites ×1). Suites are single runs; effort is highest supported unless the source's model notes say otherwise. No per-model confidence intervals are supplied. Missing suite results stay missing, not zero. Cost is per successful task.

### Terminal-Bench — Terminal-Bench 4.1

[Source](https://www.tbench.ai/) · 76 scored entries · published: 2026-12-22 · observed: 2026-12-23 · **available**

| Rank | Model / configuration | Score |
|---|---|---|
| 1 | Copilot Fusion (max) / GitHub Copilot | 71.2 |
| 2 | Opus 5.6 (max) / Claude Code | 70.3 |
| 3 | Sonnet 5.6 (max) / Claude Code | 69.4 |
| 4 | GPT-6.3 Astra (max) / Codex | 68.2 |
| 5 | Fable 5.2 (max) / Claude Code | 65.8 |
| 5 | Opus 5.5 (max) / Claude Code | 65.8 |
| 7 | Gemini 4 Carbon (high) / Antigravity CLI | 64.5 |
| 8 | Sonnet 5.5 (max) / Claude Code | 63.9 |
| 9 | GPT-6.2 Astra (max) / Codex | 62.1 |
| 10 | GPT-6.2 Sol (max) / Codex | 61.5 |

SYSTEM ranking: model + reasoning setting + agent harness on Terminal-Bench 4.1. Mixed harnesses must not be interpreted as an isolated model comparison. No best-agent cherry-picking or reuse in the legacy Terminal-Bench composite slots. Release dates are model release dates, NOT evaluation dates. Published ± margins reflect the source's 95% confidence half-widths across evaluation trials.


<!-- leaderboard:end -->

## Experimental composite evidence audit

The old five-pillar geometric aggregate lives in `output/leaderboard.json` (singular). It is not
the dashboard default. It requires five distinct measurements across three pillars, at least
five comparator models, and evidence in every capability domain across the cohort before it
publishes rankings. Usage is context-only, split aliases count once, and data gaps are visible.

<!-- composite:start -->

**Experimental composite withheld.**

- Only 0 comparable models; need at least 5.
- No comparable data for entire pillars: agentic, coding, human_preference, knowledge_reasoning, math.

429 models remain in the evidence roster; none are deleted for being absent from a usage top ten. Use the source-native rankings above. Missing data is not a low score.

<!-- composite:end -->

For compatible, cited composite observations, use `data/manual/scores.csv`:
`benchmark,model,score,as_of,source,notes[,ci95_lo,ci95_hi]`. Rows retain their individual dates
and citations and augment, rather than replace, a benchmark's roster. Never put a new benchmark
version or a different agent harness in an old metric slot just to obtain more coverage.

## Tests and synthetic demo

```bash
pytest -q                         # scoring, integrity, parsers, provenance, retention
ruff check hierarchy tests
npm ci && npm test                 # dashboard data/rendering/interaction regressions
python -m hierarchy demo           # explicitly synthetic; separate demo outputs
```

The demo writes `output/demo_leaderboard.{json,csv}` only and is never substituted for live data.
The historical dashboard preview image also uses synthetic data and is not a current screenshot.

<details><summary>Synthetic composite example (not current model rankings)</summary>

<!-- demo-leaderboard:start -->

> ⚠️ **Synthetic demo data** (see `demo/scores.csv`) — illustrates the output shape only. Run `python -m hierarchy run` for a real leaderboard.

Tier hierarchy (G-score 0-100) — generated 2026-12-20 08:09 UTC — SYNTHETIC DEMO DATA
────────────────────────────────────────────────────────────────
T1 │ claude opus 4.5 · gemini 3 pro · gpt 5.1
T2 │ grok 4.1
T3 │ deepseek v3.2 · kimi k2.5
T4 │ glm 4.7 · qwen3 max
T5 │ gpt 5 mini · minimax m2.5
T6 │ mistral large 3
T7 │ llama 4 maverick
────────────────────────────────────────────────────────────────
Tiers are a bootstrap grouping heuristic, not proof of equivalence (METHODOLOGY.md).

| # | Model | Tier | G | 95% CI | Hum. | Know. | Math | Code | Agent | Cov. | Flags |
|---|-------|------|---|--------|---|---|---|---|---|------|-------|
| 1 | `gpt 5.1` | T1 | **93.6** | 89.1–95.9 | 98 | 96 | 94 | 96 | 94 | 94% | – |
| 2 | `gemini 3 pro` | T1 | **93.0** | 89.4–94.8 | 100 | 98 | 100 | 89 | 84 | 94% | – |
| 3 | `claude opus 4.5` | T1 | **88.8** | 84.1–92.8 | 93 | 86 | 84 | 95 | 100 | 94% | – |
| 4 | `grok 4.1` | T2 | **73.2** | 68.7–77.5 | 80 | 76 | 75 | 70 | 71 | 94% | – |
| 5 | `kimi k2.5` | T3 | **60.6** | 55.8–65.1 | 65 | 57 | 61 | 69 | 58 | 94% | – |
| 6 | `deepseek v3.2` | T3 | **59.7** | 54.7–64.2 | 56 | 66 | 69 | 65 | 59 | 94% | – |
| 7 | `glm 4.7` | T4 | **52.7** | 48.2–57.0 | 62 | 46 | 53 | 53 | 48 | 94% | – |
| 8 | `qwen3 max` | T4 | **47.4** | 42.8–51.8 | 52 | 47 | 48 | 46 | 42 | 94% | – |
| 9 | `gpt 5 mini` | T5 | **36.6** | 32.2–40.7 | 43 | 33 | 39 | 34 | 33 | 94% | – |
| 10 | `minimax m2.5` | T5 | **31.3** | 27.2–35.0 | 40 | 23 | 34 | 33 | 26 | 90% | – |
| 11 | `mistral large 3` | T6 | **13.2** | 8.6–16.0 | 18 | 11 | 13 | 11 | 11 | 91% | – |
| 12 | `llama 4 maverick` | T7 | **4.9** | 4.9–4.9 | 5 | 5 | 5 | 5 | 5 | 94% | – |

<!-- demo-leaderboard:end -->

</details>

## Subscription routing

<!-- subscriptions:start -->

### Coding subscriptions & AutoRouter routing

Commercial coding subscriptions joined to verified Model Atlas and Terminal-Bench 4.1 evidence (observed `2026-12-04`). Subscription caps are commercial routing overlays — never inputs to capability scores. Full 37-model OpenCode Go catalog, peer plans, and harness compatibility live in [`output/subscriptions.json`](output/subscriptions.json), [`output/subscriptions.csv`](output/subscriptions.csv), and the [**live dashboard Subscription Routing explorer**](https://nan0pk.github.io/model-hierarchy/dashboard/#subscriptions).

| Provider | Entry API plan | Catalog | Quota windows | Peak Atlas model | Peak Terminal-Bench | [Autorouter](https://github.com/Nan0pk/Autorouter) fit |
|---|---:|---:|---|---|---|---|
| [OpenCode Go](https://opencode.ai/console/go) | $10/mo (Go) | 37 | 20% per 5h rolling · 50% per week (Mon 00:00 UTC) · shared pool across paid models (live `/usage`) | Kimi K3.1 Pro (**57.0**, #12) | Kimi K3.1 Pro (**59.7%**, #16) | Native first-class target |
| [Command Code](https://commandcode.ai/pricing) | $10/mo (GOAT) | 113 | GOAT: $20/5h, $50/7d, $100/mo · Pro: $22/5h, $55/7d, $110/mo · $1 Go plan is CLI-only (excludes Provider API) (no live meter) | Gemini 4 Neon (**91.4**, #3) | Claude Fable 5.2 (**65.8%**, #5) | Highest frontier ceiling ($20 Pro+), manual meter confirmation |
| [Synthetic](https://synthetic.new/pricing) | $9/mo (Go) | 9 | Weekly regenerating pool (+2% every 202 min — no 5-hour lockout) · Big ($90+) adds zero-quota Infinite mode (live `/usage`) | Kimi K3.1 Pro (**57.0**, #12) | Kimi K3.1 Pro (**59.7%**, #16) | Best ZDR continuous-regen open pool (no 5h lockouts) |
| [Ollama Cloud](https://ollama.com/pricing) | $20/mo (Pro) | 26 | Monthly credit pool only ($60 on $20 Pro, $300 on $100 Max) — NO 5-hour or weekly caps · 3 / 10 concurrent (no live meter) | Kimi K3.1 Pro (**57.0**, #12) | Kimi K3.1 Pro (**59.7%**, #16) | Best burst-friendly open pool (zero 5-hour or weekly throttles) |
| [Z.ai GLM Coding Plan](https://docs.z.ai/devpack/overview) | $18/mo (Lite) | 3 | 5h + weekly credit windows (2k/10k Lite, 12k/60k Pro, 28k/140k Max) · 50% off-peak outside Mon–Fri 14–18 UTC+8 (no live meter) | GLM-5.4 (**35.1**, #20) | GLM-5.4 (**44.2%**, #37) | Clean single-lab GLM ladder with off-peak 2x headroom |
| [MiniMax M Plan](https://platform.minimax.io/docs/guides/pricing-token-plan) | $22/mo (Go) | 3 | MiniMax M4 uses weekly-only cap (no 5h throttle) · MiniMax M3.1 Flash uses 5h + weekly caps (no live meter) | MiniMax M4 (**49.5**, #18) | – | Focused 2-tier MiniMax pair (weekly-only M4 specialist) |
| [Alibaba Coding Plan](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/coding-plan) | $50/mo (Pro) | 8 | Request-metered (not token-metered): 6,000 req / 5h · 45,000 / wk · 90,000 / mo (Lite plan discontinued) (no live meter) | – | – | High request quota for long contexts, but lags 1 generation on models |
| [Chutes.ai (PAYG ref.)](https://chutes.ai/pricing) | PAYG | 40 | No monthly subscription — strictly metered pay-per-token (PAYG) + optional TEE confidential compute (no live meter) | Qwen4 Max (**54.8**, #14) | Qwen4 Max (**45.2%**, #34) | Not a subscription (excluded by AutoRouter included-only policy; useful as PAYG/TEE overflow) |

#### AutoRouter harness takeaways (`Nan0pk/Autorouter`)

- **Hermes AutoRouter (`routine` + `specialist` pair):** OpenCode Go is the only subscription with a native bridge (`autorouter-opencode-go`) and live percentage window telemetry (`/inference/go/v1/usage`), with **29 of 37** models eligible (**27** no-training default, **22** strict 0-day ZDR; `beam-contributor` and `iceman-contributor-free` are OpenCode-only; 6 decision/embedding models lack `tools=true`). Recommended $10 Go pair: `deepseek-v4.1-flash` (`$100` cap, ~43.3k req/5h, Atlas **54.9** #20) or `glm-5.3` (`$200` cap, TB **41.2%**) as `routine`, paired with `gemini-4-argon` (`$15` cap, Atlas **84.8** #6) or `kimi-k3.1-pro` (`$60` cap, TB **59.7%** #12) as `specialist`.
- **Command Code (`GOAT $10` / `Pro $20`) vs OpenCode Go (`$10` / `$40`):** `$1 Go` excludes the Provider API. On `$10 GOAT`, OpenCode Go gives **3×** the Kimi K3.1 Pro cap (`$60` vs `$20`), **2.9×** GLM-5.3 (`$200` vs `$70`), **6.7×** Hy4 Flash (`$100` vs `$15`), and includes `Gemini 4 Argon` (`$0` on GOAT). Stepping up to **Command Code Pro (`$20/mo`)** unlocks true top-3 frontier specialists absent from OpenCode Go — **Gemini 4 Neon** (Atlas **95.5**, #1), **Gemini 4 Carbon** (**92.9**, #3), and **GPT-6.2 Sol** (**71.3**, #12, TB **61.5%**) — but requires `--confirm-allowance` in Hermes and keeps Claude models on `/v1/messages` only (unusable as Hermes `routine`).
- **Window-lockout & open-weight alternatives:** **Ollama Cloud** (`$20 Pro` = `$60` pool) removes 5-hour and weekly throttles entirely for sprint workloads; **Synthetic** (`$9`/`$30`/`$90`) regenerates quota continuously (+2% every 202m) and offers zero-quota `infinite:` background `DeepSeek-V4.1-Flash-1017` on `$90 Big`; **Z.ai** (`$18+`) and **MiniMax M Plan** (`$22+`) provide single-lab ladders; **Chutes.ai** is metered PAYG (`billing=metered`), not an included subscription.
- **OpenCode `gate-router` (`T0`–`T5` live December 2026 ladder on OpenCode Go):** `T0` `beam-contributor` / `hy4-flash` (`$100`) → `T1` `mimo-v2.6-flash` (`$60`) / `glm-5.3-flash` (`$60`) / `deepseek-v4.1-flash` (`$100`) → `T2` `glm-5.3` (`$200`) / `hy4` (`$60`) → `T3` `mimo-v2.6-pro` / `minimax-m3.1-flash` / `claude-haiku-5-5` → `T4` `kimi-k3.1-pro` (`$60`) / `qwen4-max` (`$15`, Atlas **70.7**) / `glm-5.4` (`$15`, Atlas **60.1**) → `T5` `gemini-4-argon` (`$15`, Atlas **84.8**). Note slug updates from earlier `opencode.jsonc` examples: `beam-free` → `beam-contributor`, `step-5-preview` → `step-5`, `longcat-2.0` → `longcat-2.5`.

<details><summary>OpenCode Go — top scored chat models (of 37 total; full roster in dashboard & CSV)</summary>

| Slug (`opencode-go/…`) | Model | Go / Plus cap | 5h est. req (Go) | Atlas | Terminal-Bench | AA $/task | Gate | Hermes |
|---|---|---:|---:|---:|---:|---:|---|---|
| `kimi-k3.1-pro` | Kimi K3.1 Pro | $60 / $120 | ~588 | **57.0** (#12) | 59.7% | $4.59 | `T4` | specialist (eligible) |
| `qwen4-max` | Qwen4 Max | $15 / $60 | ~463 | **54.8** (#14) | 45.2% | $3.72 | `T4` | specialist (eligible) |
| `muse-spark-1.3-contributor` | Muse Spark 1.3 Contributor | $60 / $120 | ~45,300 | **52.2** (#16) | 14.8% | – | `T2` | both (privacy_opt_in) |
| `minimax-m4` | MiniMax M4 | $15 / $60 | ~790 | **49.5** (#18) | – | $1.70 | `T4` | specialist (eligible) |
| `glm-5.4` | GLM-5.4 | $15 / $60 | ~198 | **35.1** (#20) | 44.2% | $5.04 | `T4` | specialist (eligible) |
| `mimo-v2.6-pro` | MiMo-V2.6-Pro | $15 / $60 | ~3,260 | **34.1** (#21) | 27.0% | $0.32 | `T3` | both (eligible) |
| `grok-4.7` | Grok 4.7 | $15 / $60 | ~169 | **30.7** (#22) | 38.8% | $11.31 | `T3` | specialist (eligible) |
| `glm-5.3-flash` | GLM-5.3-Flash | $60 / $180 | ~6,320 | **25.7** (#23) | 37.0% | $0.81 | `T1` | routine (eligible) |
| `claude-haiku-5-5` | Claude Haiku 5.5 | $15 / $60 | ~3,850 | **24.9** (#24) | 40.0% | $0.84 | `T3` | both (eligible) |
| `gpt-6-luna` | GPT-6 Luna | $15 / $60 | ~4,230 | **11.0** (#28) | 15.2% | $0.14 | `T2` | routine (eligible) |
| `gemini-4-argon` | Gemini 4 Argon | $15 / $60 | ~142 | – | 55.5% | – | `T5` | specialist (eligible) |
| `glm-5.3` | GLM-5.3 | $200 / $400 | ~2,640 | – | 41.2% | – | `T2` | both (eligible) |
| `deepseek-v4.1-flash` | DeepSeek V4.1 Flash 1017 | $100 / $200 | ~43,300 | – | 38.5% | – | `T1` | routine (eligible) |
| `hy4` | Hy4 | $60 / $240 | ~2,710 | – | 37.9% | $1.19 | `T2` | both (eligible) |
| `kimi-k3` | Kimi K3 | $15 / $60 | ~98 | – | 23.0% | – | `T3` | specialist (eligible) |
| `hy4-preview` | Hy4 preview | $30 / $120 | ~1,350 | – | 19.1% | – | `T2` | routine (eligible) |

</details>

<!-- subscriptions:end -->

## Repository map

```text
config/leaderboards.yaml        source-native metric versions, adapters, qualifications
config/subscriptions.yaml       commercial coding subscriptions & AutoRouter harness metadata
config/weights.yaml             experimental composite weights and publication gates
config/models.yaml              reviewed exact identity aliases (not family merging)
hierarchy/boards.py             native snapshots, integrity, ranks, provenance, export
hierarchy/prune.py              snapshot deduplication and retention pruning
hierarchy/subscriptions.py      subscription reconciliation against Atlas & native boards
hierarchy/fetch/boards.py        version-pinned public source adapters + refresh health
hierarchy/pipeline.py            composite, sparse-cohort gates, evidence diagnostics
data/leaderboards/               retained dated native snapshots + fetch status
data/evidence/                   dated source transcriptions and capture notes
data/raw/, data/manual/          legacy composite observations
output/atlas.{json,csv}           Atlas model and effort rankings (node dashboard/export.mjs)
output/subscriptions.{json,csv}   coding subscriptions joined to Atlas & Terminal-Bench
output/leaderboards.{json,csv}    main native-board publication (plural)
output/catalogue.json             cross-board name discovery index (not used for scoring)
output/leaderboard.{json,csv}     experimental composite and evidence audit (singular)
dashboard/                      static, source-aware explorer
METHODOLOGY.md                   current normative specification
docs/RANKING_AUDIT.md             findings and repairs
```

## Automation

The daily workflow (`.github/workflows/daily.yml`) fetches, deduplicates unchanged upstream releases,
prunes superseded snapshots (`python -m hierarchy prune`), validates, publishes, runs both Python
(`pytest`, `ruff`) and dashboard (`npm test`) suites, and commits only when meaningful data or
status changes occur (suppressing timestamp-only commits). Pull requests and pushes to `main` are
verified offline by `.github/workflows/tests.yml`.

No secrets are required by the public-source adapters. Sites can change or block scraping;
transparent failure reporting and dated last-good snapshots are part of the ranking, not an
excuse to re-date old results.

## Maintenance model

Built to run unattended: the daily job fetches, validates, publishes, tests, and commits only
meaningful changes. Human action is needed when a source changes *meaning*, not when it
changes *markup*.

**Automatic — no action needed**

- A failing source retains its dated last-good snapshot, keeps its recorded dates, and shows
  the failure in the dashboard; the other boards keep publishing. The Atlas ranking re-widens
  by itself when a board recovers.
- `dashboard/stamps.mjs` rewrites the dashboard's cache-busting `?v=` hashes each daily build,
  so a forgotten stamp heals itself; `scripts/sync_version.py` propagates
  `hierarchy.METHOD_VERSION` into `pyproject.toml` and `config/leaderboards.yaml`.
- Persisted refresh failures open, update, and close a GitHub issue automatically
  (`scripts/report_refresh_failures.py`), so a broken adapter becomes a visible TODO instead
  of a line in an Actions log.

**Deliberate — needs you**

- A source changing metric version or semantics (e.g. a new Artificial Analysis index) fails
  closed by design. Migrate deliberately: review, bump the pin, add fixtures, add a changelog
  line. The adapter error now lists the versions the source mentions to make that review a
  five-minute task.
- Methodology edits stay manual on purpose; `hierarchy validate` and the tests fail if the
  stated version drifts from the code.
