"""Commercial subscription routing overlay joined to verified Atlas & native boards.

Subscription catalogs and allowance caps are commercial routing metadata — never
capability inputs to Model Atlas or the experimental five-pillar composite.
Unscored models keep null scores (rendered as —), never synthetic zeros.
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import math
import pathlib
import re
import statistics
from urllib.parse import urlparse

import yaml

from .config import CONFIG_DIR, OUTPUT_DIR
from .names import _load_aliases

SUBSCRIPTION_MARKERS = ("<!-- subscriptions:start -->", "<!-- subscriptions:end -->")

VALID_KINDS = {"chat", "decision", "embedding"}
VALID_HERMES_STATUS = {
    "eligible",
    "privacy_opt_in",
    "opencode_only",
    "non_agentic",
    "messages_only",
    "excluded_metered",
}
VALID_HERMES_ROLES = {"routine", "specialist", "both", "excluded"}
VALID_GATE_TIERS = {None, "T0", "T1", "T2", "T3", "T4", "T5"}

_EFFORT_RE = re.compile(
    r"^(none|minimal|low|medium|high|xhigh|max|reasoning|non-reasoning|thinking|non-thinking)$",
    re.IGNORECASE,
)
_PAREN_RE = re.compile(r"^(.*?)\s+\(([^()]+)\)$")
_TRAILING_XHIGH_RE = re.compile(r"^(.*?)\s+(xhigh)$", re.IGNORECASE)
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _safe_https(url: str | None, field: str) -> str | None:
    if url is None:
        return None
    if not isinstance(url, str) or not url.strip():
        raise ValueError(f"{field}: URL must be a non-empty string or null")
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError(f"{field}: unsafe or non-https URL {url!r}")
    return url


def board_identity(label: str) -> tuple[str, str | None]:
    """Match dashboard/hierarchy.js identity() exactly."""
    match = _PAREN_RE.match(label)
    if not match:
        trailing = _TRAILING_XHIGH_RE.match(label)
        if trailing:
            return trailing.group(1), trailing.group(2)
        return label, None
    parts = [part.strip() for part in match.group(2).split(",")]
    effort, qualifiers = parts[0], parts[1:]
    if not _EFFORT_RE.match(effort):
        return label, None
    retained = [q for q in qualifiers if q.lower() != "default fallback"]
    model = f"{match.group(1)} ({', '.join(retained)})" if retained else match.group(1)
    return model, effort


def canonical_board_key(name: str, aliases: dict[str, str]) -> str:
    """Match dashboard/hierarchy.js canonical() exactly."""
    key = re.sub(r"[\s\-_]+", " ", name.lower()).strip()
    return aliases.get(key, key)


def candidate_keys(model_spec: dict, aliases: dict[str, str]) -> list[str]:
    """Ordered, deduplicated canonical keys for joining a subscription model to boards."""
    raw_candidates: list[str] = []
    cid = model_spec.get("canonical_id")
    if isinstance(cid, str) and cid.strip():
        raw_candidates.append(cid.split("/")[-1])
    name = model_spec.get("name")
    if isinstance(name, str) and name.strip():
        raw_candidates.append(name)
    for extra in model_spec.get("match_keys") or []:
        if isinstance(extra, str) and extra.strip():
            raw_candidates.append(extra)
    seen: set[str] = set()
    ordered: list[str] = []
    for item in raw_candidates:
        base, _ = board_identity(item)
        key = canonical_board_key(base, aliases)
        if key and key not in seen:
            seen.add(key)
            ordered.append(key)
    return ordered


def load_subscription_config(path: pathlib.Path = CONFIG_DIR / "subscriptions.yaml") -> dict:
    if not path.exists():
        raise ValueError(f"missing subscription config: {path}")
    cfg = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if cfg.get("schema_version") != 1:
        raise ValueError(f"{path.name}: schema_version must be 1")
    observed_at = cfg.get("observed_at")
    if not isinstance(observed_at, str) or not _ISO_DATE_RE.match(observed_at):
        raise ValueError(f"{path.name}: observed_at must be YYYY-MM-DD")
    if not isinstance(cfg.get("qualification"), str) or not cfg["qualification"].strip():
        raise ValueError(f"{path.name}: qualification is required")

    providers = cfg.get("providers")
    if not isinstance(providers, dict) or not providers:
        raise ValueError(f"{path.name}: providers mapping must be non-empty")

    for pid, p in providers.items():
        if not isinstance(p.get("label"), str) or not p["label"].strip():
            raise ValueError(f"providers.{pid}: label is required")
        if not isinstance(p.get("subscription"), bool):
            raise ValueError(f"providers.{pid}: subscription must be a boolean")
        _safe_https(p.get("url"), f"providers.{pid}.url")
        _safe_https(p.get("docs_url"), f"providers.{pid}.docs_url")
        _safe_https(p.get("models_endpoint"), f"providers.{pid}.models_endpoint")
        _safe_https(p.get("api_base"), f"providers.{pid}.api_base")
        _safe_https(p.get("live_usage_api"), f"providers.{pid}.live_usage_api")

        plans = p.get("plans")
        if not isinstance(plans, list) or not plans:
            raise ValueError(f"providers.{pid}: plans must be a non-empty list")
        plan_ids: set[str] = set()
        for plan in plans:
            pl_id = plan.get("id")
            if not isinstance(pl_id, str) or not pl_id or pl_id in plan_ids:
                raise ValueError(f"providers.{pid}: invalid or duplicate plan id {pl_id!r}")
            plan_ids.add(pl_id)
            fee = plan.get("monthly_usd")
            if isinstance(fee, bool) or not isinstance(fee, (int, float)) or not math.isfinite(fee) or fee < 0:
                raise ValueError(f"providers.{pid}.plans.{pl_id}: monthly_usd must be finite >= 0")

        models = p.get("models")
        if not isinstance(models, list) or not models:
            raise ValueError(f"providers.{pid}: models must be a non-empty list")
        seen_ids: set[str] = set()
        for m in models:
            mid = m.get("id")
            if not isinstance(mid, str) or not mid.strip():
                raise ValueError(f"providers.{pid}: model id must be a non-empty string")
            if mid in seen_ids:
                raise ValueError(f"providers.{pid}: duplicate model id {mid!r}")
            seen_ids.add(mid)
            if not isinstance(m.get("name"), str) or not m["name"].strip():
                raise ValueError(f"providers.{pid}.{mid}: name is required")
            if m.get("kind") not in VALID_KINDS:
                raise ValueError(f"providers.{pid}.{mid}: invalid kind {m.get('kind')!r}")
            if m.get("hermes_status") not in VALID_HERMES_STATUS:
                raise ValueError(f"providers.{pid}.{mid}: invalid hermes_status {m.get('hermes_status')!r}")
            if m.get("hermes_role") not in VALID_HERMES_ROLES:
                raise ValueError(f"providers.{pid}.{mid}: invalid hermes_role {m.get('hermes_role')!r}")
            if m.get("gate_tier") not in VALID_GATE_TIERS:
                raise ValueError(f"providers.{pid}.{mid}: invalid gate_tier {m.get('gate_tier')!r}")
            pricing = m.get("pricing") or {}
            for pk in ("input_per_m", "output_per_m", "cache_read_per_m"):
                val = pricing.get(pk)
                if val is not None and (
                    isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val) or val < 0
                ):
                    raise ValueError(f"providers.{pid}.{mid}.pricing.{pk}: must be finite >= 0")
            allowances = m.get("allowances")
            if not isinstance(allowances, dict) or not allowances:
                raise ValueError(f"providers.{pid}.{mid}: allowances mapping is required")
            for ak, av in allowances.items():
                if ak not in plan_ids:
                    raise ValueError(f"providers.{pid}.{mid}.allowances.{ak}: unknown plan id")
                if av is not None and not isinstance(av, str):
                    if isinstance(av, bool) or not isinstance(av, (int, float)) or not math.isfinite(av) or av < 0:
                        raise ValueError(f"providers.{pid}.{mid}.allowances.{ak}: numeric cap must be finite >= 0")
            req5h = m.get("est_requests_5h_go")
            if req5h is not None and (isinstance(req5h, bool) or not isinstance(req5h, int) or req5h < 0):
                raise ValueError(f"providers.{pid}.{mid}.est_requests_5h_go: must be integer >= 0 or null")

        if pid == "opencode_go":
            counts = p.get("catalog_counts") or {}
            if len(models) != counts.get("total"):
                raise ValueError(
                    f"opencode_go: models list has {len(models)} entries, expected catalog_counts.total={counts.get('total')}"
                )
            for kind_name in ("chat", "decision", "embedding"):
                actual = sum(1 for m in models if m["kind"] == kind_name)
                if actual != counts.get(kind_name):
                    raise ValueError(
                        f"opencode_go: {actual} {kind_name} models, expected {counts.get(kind_name)}"
                    )
    return cfg


def _index_boards(leaderboards: dict, atlas: dict, aliases: dict[str, str]) -> dict:
    """Index Atlas model scores and per-board observations by canonical key."""
    atlas_by_key: dict[str, dict] = {}
    for row in (atlas.get("models") or {}).get("rows") or []:
        key = canonical_board_key(row["model"], aliases)
        atlas_by_key[key] = row

    board_groups: dict[str, dict[str, list[dict]]] = {}
    for bid, board in (leaderboards.get("boards") or {}).items():
        if board.get("status") != "available":
            continue
        groups: dict[str, list[dict]] = {}
        for row in board.get("rows") or []:
            score = row.get("score")
            if score is None or isinstance(score, bool) or not math.isfinite(score):
                continue
            base_model, _ = board_identity(row["model"])
            key = canonical_board_key(base_model, aliases)
            groups.setdefault(key, []).append(row)
        board_groups[bid] = groups
    return {"atlas": atlas_by_key, "boards": board_groups}


def _match_board_summary(keys: list[str], groups: dict[str, list[dict]], mode: str = "median") -> dict | None:
    matched_rows: list[dict] = []
    seen_ids: set[str] = set()
    for key in keys:
        for row in groups.get(key, []):
            rid = str(row.get("id") or row.get("model"))
            if rid not in seen_ids:
                seen_ids.add(rid)
                matched_rows.append(row)
    if not matched_rows:
        return None
    scores = [float(r["score"]) for r in matched_rows]
    best_row = max(matched_rows, key=lambda r: float(r["score"]))
    score_val = max(scores) if mode == "max" else float(statistics.median(scores))
    costs = [
        float(r["cost_per_task"])
        for r in matched_rows
        if r.get("cost_per_task") is not None and math.isfinite(r["cost_per_task"])
    ]
    success_costs = [
        float(r["cost_per_success"])
        for r in matched_rows
        if r.get("cost_per_success") is not None and math.isfinite(r["cost_per_success"])
    ]
    ranked = [int(r["rank"]) for r in matched_rows if r.get("rank") is not None]
    return {
        "score": round(score_val, 1),
        "best_score": round(float(best_row["score"]), 1),
        "best_rank": min(ranked) if ranked else None,
        "best_model": best_row["model"],
        "harness": best_row.get("harness"),
        "cost_per_task": round(float(statistics.median(costs)), 4) if costs else None,
        "cost_per_success": round(float(statistics.median(success_costs)), 4) if success_costs else None,
        "n_settings": len(matched_rows),
    }


def _enrich_model(model_spec: dict, index: dict, aliases: dict[str, str]) -> dict:
    keys = candidate_keys(model_spec, aliases)
    atlas_row = next((index["atlas"][k] for k in keys if k in index["atlas"]), None)

    aa = _match_board_summary(keys, index["boards"].get("artificial_analysis", {}), mode="median")
    arena = _match_board_summary(keys, index["boards"].get("arena_text", {}), mode="median")
    livebench = _match_board_summary(keys, index["boards"].get("livebench", {}), mode="median")
    tb = _match_board_summary(keys, index["boards"].get("terminal_bench", {}), mode="max")

    model_evaluators = sum(1 for b in (aa, arena, livebench) if b is not None)
    aa_cost = (
        atlas_row["cost_per_task"]
        if atlas_row and atlas_row.get("cost_per_task") is not None
        else (aa["cost_per_task"] if aa else None)
    )

    return {
        **model_spec,
        "canonical_key": keys[0] if keys else canonical_board_key(model_spec["name"], aliases),
        "matched_keys": keys,
        "evaluation": {
            "atlas_rank": atlas_row["rank"] if atlas_row else None,
            "atlas_score": atlas_row["atlas_score"] if atlas_row else None,
            "atlas_evaluators": atlas_row["evaluators"] if atlas_row else model_evaluators,
            "aa_score": aa["score"] if aa else None,
            "aa_rank": aa["best_rank"] if aa else None,
            "aa_cost_per_task": aa_cost,
            "arena_elo": arena["score"] if arena else None,
            "arena_rank": arena["best_rank"] if arena else None,
            "livebench_score": livebench["score"] if livebench else None,
            "livebench_rank": livebench["best_rank"] if livebench else None,
            "livebench_cost_per_success": livebench["cost_per_success"] if livebench else None,
            "terminal_bench_score": tb["best_score"] if tb else None,
            "terminal_bench_rank": tb["best_rank"] if tb else None,
            "terminal_bench_harness": tb["harness"] if tb else None,
        },
    }


def _primary_numeric_cap(model: dict, plans: list[dict]) -> float | None:
    """Entry API-eligible plan numeric dollar cap if published, else None."""
    api_plans = [p["id"] for p in plans if p.get("api_eligible", True)]
    for pid in api_plans:
        val = (model.get("allowances") or {}).get(pid)
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return float(val)
    return None


def build_subscription_report(
    cfg: dict | None = None,
    leaderboards: dict | None = None,
    atlas: dict | None = None,
    aliases: dict[str, str] | None = None,
) -> dict:
    cfg = cfg or load_subscription_config()
    if leaderboards is None:
        lb_path = OUTPUT_DIR / "leaderboards.json"
        leaderboards = json.loads(lb_path.read_text(encoding="utf-8")) if lb_path.exists() else {"boards": {}}
    if atlas is None:
        atlas_path = OUTPUT_DIR / "atlas.json"
        atlas = json.loads(atlas_path.read_text(encoding="utf-8")) if atlas_path.exists() else {"models": {"rows": []}}
    if aliases is None:
        aliases = dict(leaderboards.get("aliases") or _load_aliases())

    index = _index_boards(leaderboards, atlas, aliases)
    enriched_providers: dict[str, dict] = {}
    cross_map: dict[str, dict] = {}

    for pid, p in cfg["providers"].items():
        api_plans = [pl for pl in p["plans"] if pl.get("api_eligible", True)]
        entry_plan = min(api_plans, key=lambda pl: pl["monthly_usd"]) if api_plans else p["plans"][0]
        models = [_enrich_model(m, index, aliases) for m in p["models"]]
        for m in models:
            m["entry_cap_usd"] = _primary_numeric_cap(m, p["plans"])
            raw_entry = (m.get("allowances") or {}).get(entry_plan["id"])
            if isinstance(raw_entry, (int, float)) and not isinstance(raw_entry, bool):
                entry_quota_usd = float(raw_entry)
            elif raw_entry is not None and isinstance(entry_plan.get("pool_usd_monthly"), (int, float)):
                entry_quota_usd = float(entry_plan["pool_usd_monthly"])
            else:
                entry_quota_usd = None
            m["entry_quota_usd"] = entry_quota_usd
            aa_cost = m["evaluation"].get("aa_cost_per_task")
            m["est_tasks_entry_plan"] = (
                round(entry_quota_usd / aa_cost, 1)
                if entry_quota_usd and aa_cost and aa_cost > 0
                else None
            )
            ck = m["canonical_key"]
            if m["kind"] == "chat":
                entry = cross_map.setdefault(
                    ck,
                    {
                        "canonical_key": ck,
                        "name": m["name"],
                        "evaluation": m["evaluation"],
                        "offerings": [],
                    },
                )
                entry["offerings"].append(
                    {
                        "provider_id": pid,
                        "provider_label": p["label"],
                        "subscription": p["subscription"],
                        "entry_plan_usd": entry_plan["monthly_usd"],
                        "model_id": m["id"],
                        "allowances": m["allowances"],
                        "entry_cap_usd": m["entry_cap_usd"],
                        "entry_quota_usd": m["entry_quota_usd"],
                        "est_tasks_entry_plan": m["est_tasks_entry_plan"],
                        "input_per_m": (m.get("pricing") or {}).get("input_per_m"),
                        "output_per_m": (m.get("pricing") or {}).get("output_per_m"),
                        "zdr": m.get("zdr"),
                        "hermes_status": m["hermes_status"],
                        "hermes_role": m["hermes_role"],
                        "gate_tier": m.get("gate_tier"),
                    }
                )

        atlas_ranked = [m for m in models if m["evaluation"]["atlas_score"] is not None]
        tb_scored = [m for m in models if m["evaluation"]["terminal_bench_score"] is not None]
        any_ev = [
            m
            for m in models
            if m["evaluation"]["atlas_evaluators"] > 0 or m["evaluation"]["terminal_bench_score"] is not None
        ]
        best_atlas = max(atlas_ranked, key=lambda m: m["evaluation"]["atlas_score"], default=None)
        best_tb = max(tb_scored, key=lambda m: m["evaluation"]["terminal_bench_score"], default=None)

        enriched_providers[pid] = {
            **{k: v for k, v in p.items() if k != "models"},
            "entry_api_plan": entry_plan,
            "summary": {
                "listed_models": len(models),
                "catalog_total": (p.get("catalog_counts") or {}).get("total", len(models)),
                "atlas_ranked_count": len(atlas_ranked),
                "terminal_bench_count": len(tb_scored),
                "evaluated_count": len(any_ev),
                "hermes_eligible_count": sum(
                    1 for m in models if m["hermes_status"] in {"eligible", "privacy_opt_in"}
                ),
                "hermes_no_training_count": sum(
                    1 for m in models if m["hermes_status"] == "eligible" and not m.get("training")
                ),
                "hermes_zdr_count": sum(
                    1
                    for m in models
                    if m["hermes_status"] == "eligible" and m.get("zdr") is True and not m.get("training")
                ),
                "best_atlas": (
                    {
                        "id": best_atlas["id"],
                        "name": best_atlas["name"],
                        "atlas_score": best_atlas["evaluation"]["atlas_score"],
                        "atlas_rank": best_atlas["evaluation"]["atlas_rank"],
                    }
                    if best_atlas
                    else None
                ),
                "best_terminal_bench": (
                    {
                        "id": best_tb["id"],
                        "name": best_tb["name"],
                        "score": best_tb["evaluation"]["terminal_bench_score"],
                        "rank": best_tb["evaluation"]["terminal_bench_rank"],
                        "harness": best_tb["evaluation"]["terminal_bench_harness"],
                    }
                    if best_tb
                    else None
                ),
            },
            "models": models,
        }

    cross_models = sorted(
        cross_map.values(),
        key=lambda item: (
            item["evaluation"]["atlas_score"] is None,
            -(item["evaluation"]["atlas_score"] or 0.0),
            item["evaluation"]["terminal_bench_score"] is None,
            -(item["evaluation"]["terminal_bench_score"] or 0.0),
            item["name"].lower(),
        ),
    )

    return {
        "schema_version": 1,
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "observed_at": cfg["observed_at"],
        "qualification": cfg["qualification"],
        "autorouter": cfg["autorouter"],
        "providers": enriched_providers,
        "cross_provider_models": cross_models,
    }


CSV_COLUMNS = [
    "provider_id",
    "provider_label",
    "subscription",
    "entry_plan_usd",
    "model_id",
    "model_name",
    "canonical_key",
    "kind",
    "tools",
    "open_weights",
    "zdr",
    "training",
    "entry_cap_usd",
    "entry_quota_usd",
    "est_tasks_entry_plan",
    "allowances_json",
    "est_requests_5h_go",
    "input_per_m",
    "output_per_m",
    "atlas_rank",
    "atlas_score",
    "atlas_evaluators",
    "aa_score",
    "aa_cost_per_task",
    "arena_elo",
    "livebench_score",
    "terminal_bench_score",
    "terminal_bench_harness",
    "hermes_status",
    "hermes_role",
    "gate_tier",
    "notes",
]


def subscription_csv_rows(report: dict) -> list[dict]:
    rows: list[dict] = []
    for pid, provider in report["providers"].items():
        entry_fee = provider["entry_api_plan"]["monthly_usd"]
        for m in provider["models"]:
            ev = m["evaluation"]
            pricing = m.get("pricing") or {}
            rows.append(
                {
                    "provider_id": pid,
                    "provider_label": provider["label"],
                    "subscription": provider["subscription"],
                    "entry_plan_usd": entry_fee,
                    "model_id": m["id"],
                    "model_name": m["name"],
                    "canonical_key": m["canonical_key"],
                    "kind": m["kind"],
                    "tools": m.get("tools", False),
                    "open_weights": m.get("open_weights"),
                    "zdr": m.get("zdr"),
                    "training": m.get("training", False),
                    "entry_cap_usd": m.get("entry_cap_usd"),
                    "entry_quota_usd": m.get("entry_quota_usd"),
                    "est_tasks_entry_plan": m.get("est_tasks_entry_plan"),
                    "allowances_json": json.dumps(m["allowances"], separators=(",", ":"), sort_keys=True),
                    "est_requests_5h_go": m.get("est_requests_5h_go"),
                    "input_per_m": pricing.get("input_per_m"),
                    "output_per_m": pricing.get("output_per_m"),
                    "atlas_rank": ev["atlas_rank"],
                    "atlas_score": ev["atlas_score"],
                    "atlas_evaluators": ev["atlas_evaluators"],
                    "aa_score": ev["aa_score"],
                    "aa_cost_per_task": ev["aa_cost_per_task"],
                    "arena_elo": ev["arena_elo"],
                    "livebench_score": ev["livebench_score"],
                    "terminal_bench_score": ev["terminal_bench_score"],
                    "terminal_bench_harness": ev["terminal_bench_harness"],
                    "hermes_status": m["hermes_status"],
                    "hermes_role": m["hermes_role"],
                    "gate_tier": m.get("gate_tier"),
                    "notes": m.get("notes", ""),
                }
            )
    return rows


def write_subscription_outputs(report: dict, out_dir: pathlib.Path = OUTPUT_DIR) -> tuple[pathlib.Path, pathlib.Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / "subscriptions.json"
    csv_path = out_dir / "subscriptions.csv"
    if json_path.exists():
        try:
            existing = json.loads(json_path.read_text(encoding="utf-8"))
            if (
                isinstance(existing, dict)
                and "generated_at" in existing
                and {k: v for k, v in existing.items() if k != "generated_at"}
                == {k: v for k, v in report.items() if k != "generated_at"}
            ):
                report["generated_at"] = existing["generated_at"]
        except (ValueError, OSError):
            pass
    json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    with open(csv_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=CSV_COLUMNS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(subscription_csv_rows(report))
    return json_path, csv_path


def _fmt_num(val: float | None, decimals: int = 1, suffix: str = "") -> str:
    if val is None:
        return "–"
    return f"{val:.{decimals}f}{suffix}"


def subscription_markdown(report: dict) -> str:
    """Concise, evidence-backed README summary section."""
    lines = [
        "### Coding subscriptions & AutoRouter routing",
        "",
        f"Commercial coding subscriptions joined to verified Model Atlas and Terminal-Bench 4.1 evidence "
        f"(observed `{report['observed_at']}`). Subscription caps are commercial routing overlays — never inputs "
        f"to capability scores. Full 37-model OpenCode Go catalog, peer plans, and harness compatibility live in "
        f"[`output/subscriptions.json`](output/subscriptions.json), [`output/subscriptions.csv`](output/subscriptions.csv), "
        f"and the [**live dashboard Subscription Routing explorer**](https://nan0pk.github.io/model-hierarchy/dashboard/#subscriptions).",
        "",
        "| Provider | Entry API plan | Catalog | Quota windows | Peak Atlas model | Peak Terminal-Bench | [Autorouter](https://github.com/Nan0pk/Autorouter) fit |",
        "|---|---:|---:|---|---|---|---|",
    ]
    for provider in report["providers"].values():
        entry = provider["entry_api_plan"]
        price_str = "PAYG" if not provider["subscription"] else f"${entry['monthly_usd']}/mo ({entry['label']})"
        summary = provider["summary"]
        best_a = (
            f"{summary['best_atlas']['name']} (**{summary['best_atlas']['atlas_score']:.1f}**, #{summary['best_atlas']['atlas_rank']})"
            if summary["best_atlas"]
            else "–"
        )
        best_tb = (
            f"{summary['best_terminal_bench']['name']} (**{summary['best_terminal_bench']['score']:.1f}%**, #{summary['best_terminal_bench']['rank']})"
            if summary["best_terminal_bench"]
            else "–"
        )
        meter = "live `/usage`" if provider.get("live_usage_api") else "no live meter"
        lines.append(
            f"| [{provider['label']}]({provider['url']}) | {price_str} | {summary['catalog_total']} | "
            f"{provider['window_policy']} ({meter}) | {best_a} | {best_tb} | {provider['autorouter_assessment']['verdict']} |"
        )

    go = report["providers"]["opencode_go"]
    go_chat = [m for m in go["models"] if m["kind"] == "chat"]
    go_sorted = sorted(
        go_chat,
        key=lambda m: (
            m["evaluation"]["atlas_score"] is None,
            -(m["evaluation"]["atlas_score"] or 0.0),
            -(m["evaluation"]["terminal_bench_score"] or 0.0),
            -(m.get("entry_cap_usd") or 0.0),
        ),
    )

    lines += [
        "",
        "#### AutoRouter harness takeaways (`Nan0pk/Autorouter`)",
        "",
        "- **Hermes AutoRouter (`routine` + `specialist` pair):** OpenCode Go is the only subscription with a native bridge (`autorouter-opencode-go`) and live percentage window telemetry (`/inference/go/v1/usage`), with **29 of 37** models eligible (**27** no-training default, **22** strict 0-day ZDR; `beam-contributor` and `iceman-contributor-free` are OpenCode-only; 6 decision/embedding models lack `tools=true`). Recommended $10 Go pair: `deepseek-v4.1-flash` (`$100` cap, ~43.3k req/5h, Atlas **54.9** #20) or `glm-5.3` (`$200` cap, TB **41.2%**) as `routine`, paired with `gemini-4-argon` (`$15` cap, Atlas **84.8** #6) or `kimi-k3.1-pro` (`$60` cap, TB **59.7%** #12) as `specialist`.",
        "- **Command Code (`GOAT $10` / `Pro $20`) vs OpenCode Go (`$10` / `$40`):** `$1 Go` excludes the Provider API. On `$10 GOAT`, OpenCode Go gives **3×** the Kimi K3.1 Pro cap (`$60` vs `$20`), **2.9×** GLM-5.3 (`$200` vs `$70`), **6.7×** Hy4 Flash (`$100` vs `$15`), and includes `Gemini 4 Argon` (`$0` on GOAT). Stepping up to **Command Code Pro (`$20/mo`)** unlocks true top-3 frontier specialists absent from OpenCode Go — **Gemini 4 Neon** (Atlas **95.5**, #1), **Gemini 4 Carbon** (**92.9**, #3), and **GPT-6.2 Sol** (**71.3**, #12, TB **61.5%**) — but requires `--confirm-allowance` in Hermes and keeps Claude models on `/v1/messages` only (unusable as Hermes `routine`).",
        "- **Window-lockout & open-weight alternatives:** **Ollama Cloud** (`$20 Pro` = `$60` pool) removes 5-hour and weekly throttles entirely for sprint workloads; **Synthetic** (`$9`/`$30`/`$90`) regenerates quota continuously (+2% every 202m) and offers zero-quota `infinite:` background `DeepSeek-V4.1-Flash-1017` on `$90 Big`; **Z.ai** (`$18+`) and **MiniMax M Plan** (`$22+`) provide single-lab ladders; **Chutes.ai** is metered PAYG (`billing=metered`), not an included subscription.",
        "- **OpenCode `gate-router` (`T0`–`T5` live December 2026 ladder on OpenCode Go):** `T0` `beam-contributor` / `hy4-flash` (`$100`) → `T1` `mimo-v2.6-flash` (`$60`) / `glm-5.3-flash` (`$60`) / `deepseek-v4.1-flash` (`$100`) → `T2` `glm-5.3` (`$200`) / `hy4` (`$60`) → `T3` `mimo-v2.6-pro` / `minimax-m3.1-flash` / `claude-haiku-5-5` → `T4` `kimi-k3.1-pro` (`$60`) / `qwen4-max` (`$15`, Atlas **70.7**) / `glm-5.4` (`$15`, Atlas **60.1**) → `T5` `gemini-4-argon` (`$15`, Atlas **84.8**). Note slug updates from earlier `opencode.jsonc` examples: `beam-free` → `beam-contributor`, `step-5-preview` → `step-5`, `longcat-2.0` → `longcat-2.5`.",
        "",
        "<details><summary>OpenCode Go — top scored chat models (of 37 total; full roster in dashboard & CSV)</summary>",
        "",
        "| Slug (`opencode-go/…`) | Model | Go / Plus cap | 5h est. req (Go) | Atlas | Terminal-Bench | AA $/task | Gate | Hermes |",
        "|---|---|---:|---:|---:|---:|---:|---|---|",
    ]
    for m in go_sorted[:16]:
        ev = m["evaluation"]
        go_cap = m["allowances"]["go"]
        plus_cap = m["allowances"]["go_plus"]
        cap_str = "Free (CLI)" if go_cap == "unlimited" else f"${go_cap} / ${plus_cap}"
        req_str = f"~{m['est_requests_5h_go']:,}" if m.get("est_requests_5h_go") else "–"
        atlas_str = f"**{ev['atlas_score']:.1f}** (#{ev['atlas_rank']})" if ev["atlas_score"] is not None else "–"
        tb_str = _fmt_num(ev["terminal_bench_score"], 1, "%")
        cost_str = f"${ev['aa_cost_per_task']:.2f}" if ev["aa_cost_per_task"] is not None else "–"
        lines.append(
            f"| `{m['id']}` | {m['name']} | {cap_str} | {req_str} | {atlas_str} | {tb_str} | {cost_str} | "
            f"`{m.get('gate_tier') or '–'}` | {m['hermes_role']} ({m['hermes_status']}) |"
        )
    lines += ["", "</details>"]
    return "\n".join(lines)
