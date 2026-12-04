"""Contract tests for commercial subscription routing & AutoRouter reconciliation."""

from __future__ import annotations

from argparse import Namespace
import copy
import json

import pytest
import yaml

from hierarchy import cli
from hierarchy.config import CONFIG_DIR, OUTPUT_DIR, ROOT
from hierarchy.subscriptions import (
    CSV_COLUMNS,
    SUBSCRIPTION_MARKERS,
    build_subscription_report,
    load_subscription_config,
    subscription_csv_rows,
    subscription_markdown,
    write_subscription_outputs,
)


def _synthetic_evidence_fixtures() -> tuple[dict, dict]:
    """Deterministic board + Atlas fixtures immune to daily live-leaderboard drift."""
    leaderboards = {
        "aliases": {"glm 5.3": "glm 5.3"},
        "boards": {
            "artificial_analysis": {
                "status": "available",
                "rows": [
                    {"id": "gemini 4 argon|", "model": "Gemini 4 Argon (High)", "score": 52.0, "rank": 5, "cost_per_task": 0.91},
                    {"id": "qwen4 max|", "model": "Qwen4 Max", "score": 43.0, "rank": 12, "cost_per_task": 3.27},
                    {"id": "step 5|", "model": "Step 5", "score": 40.0, "rank": 15, "cost_per_task": 1.48},
                    {"id": "qwen3.8 flash next|", "model": "Qwen3.8-Flash-Next", "score": 33.0, "rank": 22, "cost_per_task": 0.18},
                    {"id": "gemini 4 neon|", "model": "Gemini 4 Neon (High)", "score": 66.0, "rank": 1, "cost_per_task": 1.85},
                ],
            },
            "arena_text": {
                "status": "available",
                "rows": [
                    {"id": "gemini 4 argon|", "model": "gemini-4-argon", "score": 1502.4, "rank": 4},
                    {"id": "qwen4 max|", "model": "qwen4-max", "score": 1468.0, "rank": 11},
                    {"id": "glm 5.3|", "model": "glm-5.3", "score": 1481.1, "rank": 9},
                    {"id": "step 5 preview|", "model": "step-5-preview", "score": 1455.0, "rank": 16},
                    {"id": "gemini 4 neon|", "model": "gemini-4-neon", "score": 1548.0, "rank": 1},
                ],
            },
            "livebench": {
                "status": "available",
                "rows": [
                    {"id": "gemini 4 argon|", "model": "Gemini 4 Argon", "score": 79.4, "rank": 6, "cost_per_success": 0.042},
                    {"id": "minimax m4|", "model": "MiniMax-M4", "score": 73.0, "rank": 14, "cost_per_success": 0.019},
                    {"id": "gemini 4 neon|", "model": "Gemini 4 Neon", "score": 87.4, "rank": 1, "cost_per_success": 0.065},
                ],
            },
            "terminal_bench": {
                "status": "available",
                "rows": [
                    {"id": "kimi k3.1 pro|Claude Code", "model": "Kimi K3.1 Pro", "harness": "Claude Code", "score": 59.7, "rank": 11},
                    {"id": "kimi k3.1 pro|OpenHands", "model": "Kimi K3.1 Pro", "harness": "OpenHands", "score": 54.1, "rank": 18},
                    {"id": "glm 5.3|OpenCode", "model": "GLM-5.3", "harness": "OpenCode", "score": 41.2, "rank": 29},
                ],
            },
        },
    }
    atlas = {
        "models": {
            "rows": [
                {"rank": 1, "model": "Gemini 4 Neon", "atlas_score": 95.5, "evaluators": 3, "cost_per_task": 1.85},
                {"rank": 6, "model": "Gemini 4 Argon", "atlas_score": 84.8, "evaluators": 3, "cost_per_task": 0.91},
                {"rank": 14, "model": "Qwen4 Max", "atlas_score": 70.7, "evaluators": 2, "cost_per_task": 3.27},
            ]
        }
    }
    return leaderboards, atlas


def test_opencode_go_roster_has_all_37_models_and_exact_autorouter_counts():
    cfg = load_subscription_config()
    go = cfg["providers"]["opencode_go"]
    models = go["models"]
    assert len(models) == 37
    assert sum(1 for m in models if m["kind"] == "chat") == 31
    assert sum(1 for m in models if m["kind"] == "decision") == 3
    assert sum(1 for m in models if m["kind"] == "embedding") == 3

    leaderboards, atlas = _synthetic_evidence_fixtures()
    report = build_subscription_report(cfg=cfg, leaderboards=leaderboards, atlas=atlas)
    summary = report["providers"]["opencode_go"]["summary"]
    assert summary["hermes_eligible_count"] == 29
    assert summary["hermes_no_training_count"] == 27
    assert summary["hermes_zdr_count"] == 22
    opencode_only = [m["id"] for m in models if m["hermes_status"] == "opencode_only"]
    assert opencode_only == ["beam-contributor", "iceman-contributor-free"]


def test_subscription_reconciliation_joins_exact_identities_without_fuzzy_merges():
    leaderboards, atlas = _synthetic_evidence_fixtures()
    report = build_subscription_report(leaderboards=leaderboards, atlas=atlas)
    by_id = {m["id"]: m for m in report["providers"]["opencode_go"]["models"]}

    assert by_id["gemini-4-argon"]["evaluation"]["atlas_score"] == 84.8
    assert by_id["gemini-4-argon"]["evaluation"]["atlas_rank"] == 6
    assert by_id["qwen4-max"]["evaluation"]["atlas_score"] == 70.7
    # Terminal-Bench selects the highest-scoring harness entry and reports its harness explicitly.
    assert by_id["kimi-k3.1-pro"]["evaluation"]["terminal_bench_score"] == 59.7
    assert by_id["kimi-k3.1-pro"]["evaluation"]["terminal_bench_harness"] == "Claude Code"

    # Single-evaluator models keep atlas_score=None rather than fabricating a composite.
    assert by_id["glm-5.3"]["evaluation"]["atlas_score"] is None
    assert by_id["glm-5.3"]["evaluation"]["arena_elo"] == 1481.1
    assert by_id["glm-5.3"]["evaluation"]["terminal_bench_score"] == 41.2
    assert by_id["minimax-m4"]["evaluation"]["atlas_score"] is None
    assert by_id["minimax-m4"]["evaluation"]["livebench_score"] == 73.0

    # GA vs Preview / Next siblings stay strictly separate.
    assert by_id["step-5"]["evaluation"]["atlas_score"] is None
    assert by_id["step-5"]["evaluation"]["aa_score"] == 40.0
    assert by_id["step-5"]["evaluation"]["arena_elo"] is None  # fixture only has Step 5 Preview
    assert by_id["qwen3.8-flash"]["evaluation"]["aa_score"] is None  # fixture only has Qwen3.8-Flash-Next
    assert by_id["longcat-2.5"]["evaluation"]["atlas_evaluators"] == 0


def test_peer_providers_cover_command_code_open_pools_and_payg_distinction():
    leaderboards, atlas = _synthetic_evidence_fixtures()
    report = build_subscription_report(leaderboards=leaderboards, atlas=atlas)
    providers = report["providers"]
    assert set(providers) == {
        "opencode_go",
        "command_code",
        "synthetic",
        "ollama_cloud",
        "zai_coding",
        "minimax_m_plan",
        "alibaba_coding",
        "chutes_payg",
    }
    cc = providers["command_code"]
    assert cc["entry_api_plan"]["id"] == "goat"
    assert cc["entry_api_plan"]["monthly_usd"] == 10
    assert cc["plans"][0]["id"] == "cli_go" and cc["plans"][0]["api_eligible"] is False
    assert cc["summary"]["best_atlas"]["name"] == "Gemini 4 Neon"
    assert cc["summary"]["best_atlas"]["atlas_score"] == 95.5

    cc_models = {m["id"]: m for m in cc["models"]}
    assert cc_models["claude-sonnet-5-5"]["hermes_status"] == "messages_only"
    assert cc_models["claude-sonnet-5-5"]["chat_completions_translated"] is False

    chutes = providers["chutes_payg"]
    assert chutes["subscription"] is False
    assert chutes["autorouter_assessment"]["hermes_status"] == "excluded_metered"


def test_live_subscription_report_matches_published_artifacts():
    """Verify published subscriptions.json stays dynamically reconciled with live outputs."""
    recomputed = build_subscription_report()
    published = json.loads((OUTPUT_DIR / "subscriptions.json").read_text(encoding="utf-8"))
    assert {k: v for k, v in published.items() if k != "generated_at"} == {
        k: v for k, v in recomputed.items() if k != "generated_at"
    }
    for provider in published["providers"].values():
        ranked = [m for m in provider["models"] if m["evaluation"]["atlas_score"] is not None]
        if ranked:
            top = max(ranked, key=lambda m: m["evaluation"]["atlas_score"])
            assert provider["summary"]["best_atlas"]["id"] == top["id"]
            assert provider["summary"]["best_atlas"]["atlas_score"] == top["evaluation"]["atlas_score"]
        else:
            assert provider["summary"]["best_atlas"] is None


def test_subscription_config_validation_fails_closed_on_bad_urls_or_counts(tmp_path, monkeypatch, capsys):
    raw = yaml.safe_load((CONFIG_DIR / "subscriptions.yaml").read_text(encoding="utf-8"))

    bad_url = copy.deepcopy(raw)
    bad_url["providers"]["opencode_go"]["url"] = "http://insecure.example.com"
    p1 = tmp_path / "bad_url.yaml"
    p1.write_text(yaml.safe_dump(bad_url), encoding="utf-8")
    with pytest.raises(ValueError, match="non-https"):
        load_subscription_config(p1)

    bad_count = copy.deepcopy(raw)
    bad_count["providers"]["opencode_go"]["models"].pop()
    p2 = tmp_path / "bad_count.yaml"
    p2.write_text(yaml.safe_dump(bad_count), encoding="utf-8")
    with pytest.raises(ValueError, match="expected catalog_counts.total=37"):
        load_subscription_config(p2)

    monkeypatch.setattr(
        cli,
        "load_subscription_config",
        lambda: (_ for _ in ()).throw(ValueError("broken subscription spec")),
    )
    assert cli.cmd_validate(Namespace()) == 1
    assert "subscription config ERROR: broken subscription spec" in capsys.readouterr().err


def test_subscription_outputs_preserve_timestamp_on_noop_and_align_with_readme(tmp_path):
    leaderboards, atlas = _synthetic_evidence_fixtures()
    report = build_subscription_report(leaderboards=leaderboards, atlas=atlas)
    report["generated_at"] = "2026-12-04T06:00:00Z"
    json_path, csv_path = write_subscription_outputs(copy.deepcopy(report), tmp_path)

    later = copy.deepcopy(report)
    later["generated_at"] = "2026-12-04T12:34:56Z"
    write_subscription_outputs(later, tmp_path)
    saved = json.loads(json_path.read_text(encoding="utf-8"))
    assert saved["generated_at"] == "2026-12-04T06:00:00Z"

    rows = subscription_csv_rows(report)
    assert len(rows) == sum(len(p["models"]) for p in report["providers"].values())
    lines = csv_path.read_text(encoding="utf-8").strip().splitlines()
    assert lines[0] == ",".join(CSV_COLUMNS)

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert SUBSCRIPTION_MARKERS[0] in readme and SUBSCRIPTION_MARKERS[1] in readme
    assert "OpenCode Go" in subscription_markdown(report)
    assert (OUTPUT_DIR / "subscriptions.json").exists()
    assert (OUTPUT_DIR / "subscriptions.csv").exists()

    # Verify entry_quota_usd and est_tasks_entry_plan math on synthetic fixtures.
    go_argon = next(m for m in report["providers"]["opencode_go"]["models"] if m["id"] == "gemini-4-argon")
    assert go_argon["entry_quota_usd"] == 15.0
    assert go_argon["est_tasks_entry_plan"] == round(15.0 / 0.91, 1)

    go_kimi = next(m for m in report["providers"]["opencode_go"]["models"] if m["id"] == "kimi-k3.1-pro")
    assert go_kimi["entry_quota_usd"] == 60.0
    assert go_kimi["est_tasks_entry_plan"] is None  # no AA row in synthetic fixture -> never fabricated

    ollama_first = report["providers"]["ollama_cloud"]["models"][0]
    assert ollama_first["entry_quota_usd"] == 60.0

