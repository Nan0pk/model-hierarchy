"""Native boards: current source rosters, trustworthy provenance, no synthetic fallback."""
import copy
import csv
import datetime as dt
import json
import re
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest

from hierarchy.boards import (BOARD_DIR, build_board_report, load_board_config,
                              load_board_snapshots, ranked_rows, validate_snapshot,
                              write_board_outputs, write_board_snapshot)
from hierarchy.config import CONFIG_DIR, load_config
from hierarchy.fetch import boards as fetch
from hierarchy.fetch.boards import (FetchError, parse_artificial_analysis,
                                    parse_livebench, parse_livebench_release,
                                    parse_terminal_bench, parse_terminal_bench_page)
from hierarchy.render import write_outputs

AUDIT_DATE = dt.date(2026, 11, 3)


def table(headers, rows, title=""):
    return f"<title>{title}</title><table><thead><tr>" + "".join(
        f"<th>{h}</th>" for h in headers
    ) + "</tr></thead><tbody>" + "".join(
        "<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in rows
    ) + "</tbody></table>"


def rsc_page(payload_str: str, title: str = "") -> str:
    encoded = json.dumps(payload_str)
    return f"<title>{title}</title><script>self.__next_f.push([1,{encoded}])</script>"


@pytest.fixture
def audited_cfg():
    cfg = copy.deepcopy(load_board_config())
    cfg["boards"]["artificial_analysis"]["version"] = "Intelligence Index v5.0"
    cfg["boards"]["artificial_analysis"]["previous_versions"] = []
    cfg["boards"]["terminal_bench"]["version"] = "Terminal-Bench 4.0"
    cfg["boards"]["terminal_bench"]["previous_versions"] = []
    return cfg


@pytest.fixture
def audited_directory(tmp_path):
    for day, bid in [("2026-11-03", "artificial_analysis"), ("2026-11-03", "livebench"),
                     ("2026-11-03", "terminal_bench"), ("2026-10-28", "arena_text")]:
        target = tmp_path / day / f"{bid}.json"
        target.parent.mkdir(exist_ok=True)
        shutil.copyfile(BOARD_DIR / day / f"{bid}.json", target)
    return tmp_path


def test_complete_retained_rosters_and_current_configurations(audited_directory, audited_cfg):
    report = build_board_report(cfg=audited_cfg, today=AUDIT_DATE, directory=audited_directory)
    assert report["schema_version"] == 1
    assert not report["validation_issues"]
    assert {bid: b["n_scored"] for bid, b in report["boards"].items()} == {
        "artificial_analysis": 91, "arena_text": 419, "livebench": 32, "terminal_bench": 23,
    }
    aa = report["boards"]["artificial_analysis"]
    assert aa["rows"][0]["model"] == "Gemini 4 Carbon (high)"
    assert aa["rows"][0]["score"] == 59
    assert {r["model"] for r in aa["rows"]} >= {
        "Claude Opus 5.5 (max with fallback)", "GPT-6 Astra (max)", "GPT-6.1 Sol (max)",
        "Gemini 4 Argon (high)", "Kimi K3.1 Pro", "DeepSeek V4.1 Flash 1017 (max)",
    }
    assert aa["published_at"] is None
    assert aa["freshness_basis"] == "observed_at"
    assert aa["observed_at"] == "2026-11-03"
    assert "manual_transcription" in aa["retrieval_method"]
    assert "ci95" not in aa["rows"][0]
    arena = report["boards"]["arena_text"]
    assert arena["published_at"] == "2026-10-28"
    assert arena["observed_at"] is None
    assert arena["rows"][0]["votes"] == 4403
    assert arena["rows"][0]["ci95"][0] < arena["rows"][0]["score"]


def test_superseded_previous_versions_archive_cleanly_without_version_mixing(audited_directory):
    report = build_board_report(today=AUDIT_DATE, directory=audited_directory)
    assert not report["validation_issues"]
    # v5.0 and 4.0 archives must never be served under v5.0.1 and 4.1 titles.
    assert report["boards"]["artificial_analysis"]["status"] == "missing"
    assert report["boards"]["terminal_bench"]["status"] == "missing"
    assert report["boards"]["livebench"]["n_scored"] == 32


def test_november_24_v2_1_snapshots_are_fresh_and_complete(tmp_path):
    day = dt.date(2026, 11, 24)
    target = tmp_path / day.isoformat() / "artificial_analysis.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(BOARD_DIR / day.isoformat() / "artificial_analysis.json", target)
    archived_report = build_board_report(today=day, directory=tmp_path)
    assert not archived_report["validation_issues"]
    # The retained v5.0.1 snapshot archived cleanly when the pin moved on;
    # the current-board version is the pinned one and the old rows stay on disk only.
    assert archived_report["boards"]["artificial_analysis"]["version"] == f"Intelligence Index {_pinned_version()}"
    assert archived_report["boards"]["artificial_analysis"]["status"] == "missing"

    snapshots, issues = load_board_snapshots(directory=BOARD_DIR)
    assert not issues
    ref_today = max(
        dt.date.fromisoformat((snap.get("observed_at") or snap["published_at"])[:10])
        for snap in snapshots.values()
    )
    report = build_board_report(today=ref_today, directory=BOARD_DIR)
    assert not report["validation_issues"]
    for bid, board in report["boards"].items():
        # A soft-failed upstream board may temporarily age into 'stale' during
        # daily refreshes while retaining its last valid snapshot; it must never
        # be missing or corrupt.
        assert board["status"] in {"available", "stale"}, f"{bid} is {board['status']}"
    assert report["boards"]["artificial_analysis"]["version"] == f"Intelligence Index {_pinned_version()}"
    assert report["boards"]["arena_text"]["n_scored"] >= 420
    assert report["boards"]["livebench"]["published_at"] is not None
    assert report["boards"]["livebench"]["n_scored"] >= 34
    assert report["boards"]["terminal_bench"]["version"] == "Terminal-Bench 4.1"
    assert report["boards"]["terminal_bench"]["published_at"] is not None
    assert report["boards"]["terminal_bench"]["n_scored"] >= 60


def test_native_board_dates_expire_even_if_rebuilt(audited_directory, audited_cfg):
    report = build_board_report(
        cfg=audited_cfg, directory=audited_directory, today=AUDIT_DATE + dt.timedelta(days=100)
    )
    assert all(b["status"] == "expired" for b in report["boards"].values())
    assert report["boards"]["livebench"]["observed_at"] == "2026-11-03"


def test_native_rank_ties_nulls_zero_and_effort_variants():
    rows = ranked_rows([{"model": "A (max)", "score": 50}, {"model": "A (high)", "score": 50},
                        {"model": "B", "score": None}, {"model": "C", "score": 0}])
    assert [r["rank"] for r in rows] == [1, 1, 3, None]
    assert len({r["id"] for r in rows}) == 4
    assert rows[-1]["score"] is None


def test_missing_board_never_substitutes_demo(tmp_path):
    report = build_board_report(directory=tmp_path, today=AUDIT_DATE)
    assert all(b["status"] == "missing" and not b["rows"] for b in report["boards"].values())


def small_spec_and_snap():
    spec = {"url": "https://example.test", "version": "v1", "min_rows": 2, "score_range": [0, 100]}
    snap = {"board": "example", "source": spec["url"], "version": "v1", "published_at": None,
            "observed_at": "2026-11-03", "rows": [{"model": "A", "score": 20}, {"model": "B", "score": 10}]}
    return spec, snap


@pytest.mark.parametrize("mutation", [
    lambda s: s.update(version="v2"),
    lambda s: s.update(observed_at="2026-11-04"),
    lambda s: s.update(observed_at="not a date"),
    lambda s: s.update(rows=s["rows"][:1]),
    lambda s: s["rows"][0].update(score=float("nan")),
    lambda s: s["rows"][0].update(score=float("inf")),
    lambda s: s["rows"][0].update(score=True),
    lambda s: s["rows"][0].update(score=101),
    lambda s: s["rows"][0].update(ci95=[21, 22]),
    lambda s: s["rows"][1].update(model="a"),
    lambda s: s.update(source="https://untrusted.test"),
])
def test_invalid_native_snapshots_are_rejected(mutation):
    spec, snap = small_spec_and_snap()
    mutation(snap)
    with pytest.raises(ValueError):
        validate_snapshot(snap, "example", spec, today=AUDIT_DATE)


def test_terminal_harness_is_part_of_identity():
    spec, snap = small_spec_and_snap()
    snap["board"] = "terminal_bench"
    for row in snap["rows"]:
        row["model"] = "A (max)"
    snap["rows"][0]["harness"] = "Agent X"
    snap["rows"][1]["harness"] = "Agent Y"
    validate_snapshot(snap, "terminal_bench", spec, today=AUDIT_DATE)
    del snap["rows"][0]["harness"]
    with pytest.raises(ValueError, match="harness"):
        validate_snapshot(snap, "terminal_bench", spec, today=AUDIT_DATE)


def test_corrupt_newer_snapshot_does_not_destroy_last_valid(tmp_path):
    cfg = load_board_config()
    snapshots, _ = load_board_snapshots(today=AUDIT_DATE)
    snap = snapshots["livebench"]
    write_board_snapshot(snap, tmp_path)
    bad = copy.deepcopy(snap)
    bad["observed_at"] = "2026-11-04"
    bad["rows"] = []
    write_board_snapshot(bad, tmp_path)
    loaded, issues = load_board_snapshots(cfg, tmp_path, today=dt.date(2026, 11, 4))
    assert loaded["livebench"]["observed_at"] == "2026-11-03"
    assert issues


def test_fetch_failure_is_reported_and_retains_existing_snapshot(monkeypatch, tmp_path):
    cfg = load_config()
    def fail(*args):
        raise FetchError("rate limited")
    monkeypatch.setattr(fetch, "fetch_native_board", fail)
    snapshots, _ = load_board_snapshots(today=AUDIT_DATE)
    write_board_snapshot(snapshots["livebench"], tmp_path)
    before = (tmp_path / "2026-11-03/livebench.json").read_bytes()
    written, failures = fetch.fetch_boards(cfg, tmp_path, quiet=True)
    assert not written and len(failures) == 4
    assert (tmp_path / "2026-11-03/livebench.json").read_bytes() == before
    report = build_board_report(directory=tmp_path, today=AUDIT_DATE)
    assert report["boards"]["livebench"]["last_fetch"]["status"] == "failed"
    assert report["boards"]["livebench"]["n_scored"] == 32


def test_aa_table_keeps_variant_names_rounding_and_null_prices():
    html = table(["Model", "Creator", "Artificial Analysis Intelligence Index", "Cost per Task USD", "Median Tokens/s"],
                 [["A (max with fallback)", "Lab", "58", "$1.25", "99"],
                  ["A (high)", "Lab", "58", "--", "--"], ["B", "Lab", "--", "$0.00", "0"]])
    rows = parse_artificial_analysis(html)
    assert len(rows) == 3
    assert rows[0]["model"] == "A (max with fallback)"
    assert rows[0]["output_tps"] == 99
    assert rows[1]["cost_per_task"] is None
    assert rows[2]["cost_per_task"] == 0 and rows[2]["score"] is None


def test_aa_rsc_payload_retains_collapsed_variants_and_metadata():
    models = [
        {"name": "Model Alpha (Max, Default Fallback)", "modelCreatorName": "Lab A",
         "intelligenceIndex": 64.56, "contextWindowTokens": 1000000,
         "intelligenceIndexCostPerTask": 26.538, "outputSpeed": 111.4,
         "isOpenWeights": False, "deprecated": False},
        {"name": "Model Alpha (High, Default Fallback)", "modelCreatorName": "Lab A",
         "intelligenceIndex": 61.82, "contextWindowTokens": 131072,
         "intelligenceIndexCostPerTask": None, "outputSpeed": None,
         "isOpenWeights": True, "deprecated": False},
        {"name": "Unscored Placeholder", "modelCreatorName": "Lab B",
         "intelligenceIndex": None, "deprecated": False},
        {"name": "Retired Model", "modelCreatorName": "Lab C",
         "intelligenceIndex": 50.0, "deprecated": True},
    ]
    html = rsc_page(f'0:{{"initialModels":{json.dumps(models)}}}')
    rows = parse_artificial_analysis(html)
    assert len(rows) == 2
    assert rows[0] == {
        "model": "Model Alpha (Max, Default Fallback)",
        "score": 65.0,
        "provider": "Lab A",
        "context": "1M",
        "cost_per_task": 26.54,
        "output_tps": 111.0,
        "open_weights": False,
    }
    assert rows[1]["context"] == "131k" and rows[1]["open_weights"] is True


def test_livebench_suite_version_and_missing_scores():
    html = table(["Model", "Overall▼", "Agentic", "Design", "Coding", "Browser Use", "Data Analysis", "Research", "Reasoning", "Cost per successful task"],
                 [["A open", "85.7", "77.9", "83.4", "97.7", "89.8", "80.3", "82.0", "91.7", "$7.406"],
                  ["B", "60.0", "--", "70", "80", "0", "90", "40", "50", "--"]], "LiveBench 2.0")
    rows = parse_livebench(html)
    assert rows[0]["model"] == "A" and rows[0]["open_weights"]
    assert rows[1]["agentic"] is None and rows[1]["browser_use"] == 0
    with pytest.raises(FetchError, match="version"):
        parse_livebench(html.replace("LiveBench 2.0", "LiveBench 1.0"))


def test_livebench_spa_release_feed_and_unquoted_js_metadata(monkeypatch):
    js_bundle = (
        'const Yt=["20261025","20261106"],Zt="11 November 2026";'
        'const m={"model-a":{displayName:"Model A (xhigh)",organization:"Org A",openweight:!1},'
        'inkling:{displayName:"Inkling",organization:"Thinking Machines",openweight:!0},'
        '"ft-model":{displayName:"Finetune",organization:"Org B",openweight:!0,finetune:{baseKey:"inkling"}}};'
        'const hdr=["Last updated ",jsx("b",{children:Zt})," \\u2014 the latest release"];'
    )
    categories = {
        "Long Agentic": ["long_agentic"],
        "Design": ["design"],
        "Coding": ["coding"],
        "Browser": ["browser"],
        "Data Analysis": ["data_analysis"],
        "Research": ["research"],
        "Reasoning": ["reasoning"],
        "_overall_weights": {"Long Agentic": 2.0, "Coding": 1.5, "Design": 1.5},
    }
    table_csv = (
        "model,long_agentic,reasoning,coding,browser,data_analysis,research,design\n"
        "model-a,80,90,80,70,70,70,80\n"
        "inkling,50,60,n/a,0,50,50,50\n"
        "ft-model,99,99,99,99,99,99,99\n"
    )
    cost_csv = (
        "model,long_agentic,nq_long_agentic,reasoning,nq_reasoning,coding,nq_coding,"
        "browser,nq_browser,data_analysis,nq_data_analysis,research,nq_research,design,nq_design\n"
        "model-a,100,10,50,50,60,10,40,10,30,10,20,10,20,0\n"
    )
    rows, published = parse_livebench_release(
        js_bundle, categories, table_csv, cost_csv, today=dt.date(2026, 11, 24)
    )
    assert published == "2026-11-11"
    assert len(rows) == 2  # finetune excluded
    assert rows[0]["model"] == "Model A (xhigh)" and rows[0]["provider"] == "Org A"
    assert rows[0]["score"] == 77.8  # (80*2 + 80*1.5 + 80*1.5 + 90 + 70*3) / 9 = 77.78 -> 77.8
    assert rows[0]["cost_per_success"] == round((300 / 100) / 77.78 * 100, 3)
    assert rows[1]["model"] == "Inkling" and rows[1]["open_weights"] is True
    assert rows[1]["coding"] is None and rows[1]["browser_use"] == 0.0

    bad_categories = {k: v for k, v in categories.items() if k != "Research"}
    with pytest.raises(FetchError, match="suite schema"):
        parse_livebench_release(js_bundle, bad_categories, table_csv, today=dt.date(2026, 11, 24))


@pytest.mark.parametrize(("table_csv", "error"), [
    ("model,Coding\nA,99", "missing columns"),
    ("model,Agentic,Design,Coding,Browser,Data Analysis,Research,Reasoning,Coding", "duplicate"),
    ("model,Agentic,Design,Coding,Browser,Data Analysis,Research,Reasoning\nA,99", "row width"),
])
def test_livebench_rejects_incomplete_or_ambiguous_score_table(table_csv, error):
    suites = ("Agentic", "Design", "Coding", "Browser", "Data Analysis", "Research", "Reasoning")
    categories = {suite: [suite] for suite in suites}
    with pytest.raises(FetchError, match=error):
        parse_livebench_release('releases=["20261106"]', categories, table_csv,
                                today=dt.date(2026, 11, 24))


def test_terminal_systems_and_release_dates_not_eval_dates():
    html = table(["Model", "Agent", "Resolution Rate", "Release Date"],
                 [["A  ( max )", "Agent X", "64.8% ± 3.1%", "Sep 22, 2026"],
                  ["A (max)", "Agent Y", "61.0% ± 2.9%", "Sep 22, 2026"]], "Terminal-Bench 4.1")
    rows = parse_terminal_bench(html)
    assert rows[0]["model"] == "A (max)"
    assert rows[0]["release_date"] == "2026-09-22"
    assert rows[0]["margin"] == 3.1
    assert "as_of" not in rows[0] and "ci95" not in rows[0]
    with pytest.raises(FetchError, match="version"):
        parse_terminal_bench(html.replace("4.1", "4.0"))


def test_terminal_bench_rsc_extracts_display_rows_and_updated_date():
    payload = {
        "leaderboard": {"id": "lb-1", "title": "Terminal-Bench 4.1",
                        "updated_at": "2026-11-20T16:07:10+00:00"},
        "rows": [
            {"status": "display",
             "metadata": {"date": "2026-11-17", "reasoning_effort": "max",
                          "model_org": {"label": "GitHub"},
                          "model_display": {"label": "Copilot Fusion"},
                          "agent_display": {"label": "GitHub Copilot"}},
             "metrics": {"accuracy": 71.21, "display_accuracy": "**71.2%** ± 2.9%",
                         "accuracy_ci95_half_width": 2.88}},
            {"status": "hidden",
             "metadata": {"date": "2026-11-17", "reasoning_effort": "max",
                          "model_display": {"label": "Hidden"}, "agent_display": {"label": "X"}},
             "metrics": {"display_accuracy": "50.0% ± 1.0%"}},
        ],
    }
    rows, published = parse_terminal_bench_page(rsc_page(json.dumps(payload)))
    assert published == "2026-11-20"
    assert rows == [{
        "model": "Copilot Fusion (max)",
        "harness": "GitHub Copilot",
        "score": 71.2,
        "margin": 2.9,
        "release_date": "2026-11-17",
        "provider": "GitHub",
    }]
    payload["leaderboard"]["title"] = "Terminal-Bench 5.0"
    with pytest.raises(FetchError, match="4.1 version marker"):
        parse_terminal_bench_page(rsc_page(json.dumps(payload)))


def test_idempotent_outputs_do_not_churn_timestamps(tmp_path):
    report1 = build_board_report(directory=tmp_path, today=AUDIT_DATE)
    report1["generated_at"] = "2026-11-24T10:00:00+00:00"
    write_board_outputs(report1, tmp_path)
    report2 = copy.deepcopy(report1)
    report2["generated_at"] = "2026-11-24T10:05:00+00:00"
    write_board_outputs(report2, tmp_path)
    saved = json.loads((tmp_path / "leaderboards.json").read_text())
    assert saved["generated_at"] == "2026-11-24T10:00:00+00:00"
    # The discovery index ships beside the dashboard payload, not inside it.
    assert "catalogue" not in saved and "catalogue" in report2
    assert json.loads((tmp_path / "catalogue.json").read_text()) == report1["catalogue"]

    comp1 = {"generated_at": "2026-11-24 10:00 UTC", "models": [], "quality": {"status": "withheld"}}
    write_outputs(comp1, tmp_path)
    comp2 = {"generated_at": "2026-11-24 10:05 UTC", "models": [], "quality": {"status": "withheld"}}
    write_outputs(comp2, tmp_path)
    saved_comp = json.loads((tmp_path / "leaderboard.json").read_text())
    assert saved_comp["generated_at"] == "2026-11-24 10:00 UTC"


def test_raw_arena_mirror_cannot_substitute_for_style_control(monkeypatch):
    from hierarchy.fetch import base
    def unavailable(*args, **kwargs):
        raise FetchError("official dataset unavailable")
    monkeypatch.setattr(base, "_hf_rows", unavailable)
    with pytest.raises(FetchError, match="official dataset"):
        base.fetch_lm_arena({"endpoints": ["https://mirror.test/raw-elo"]}, load_config())


def test_evidence_transcriptions_match_committed_native_scores():
    for bid in ("artificial_analysis", "livebench", "terminal_bench"):
        snap = json.loads((BOARD_DIR / "2026-11-03" / f"{bid}.json").read_text())
        path = Path(snap["evidence_file"])
        import hashlib
        assert hashlib.sha256(path.read_bytes()).hexdigest() == snap["evidence_sha256"]
        with path.open() as handle:
            rows = list(csv.DictReader(handle))
        assert [(r["model"], float(r["score"])) for r in rows] == [(r["model"], r["score"]) for r in snap["rows"]]


def _pinned_version() -> str:
    spec = load_board_config()["boards"]["artificial_analysis"]
    return spec["version"].removeprefix("Intelligence Index ")


def test_aa_refuses_metric_version_migration(monkeypatch):
    spec = load_board_config()["boards"]["artificial_analysis"]
    pinned = re.escape(_pinned_version())
    monkeypatch.setattr(fetch.base, "_get", lambda url, *a, **k: SimpleNamespace(text=(
        "<h2>Artificial Analysis Intelligence Index v6.0</h2>" if "methodology" in url else "<table></table>"
    )))
    with pytest.raises(FetchError, match=f"not {pinned}"):
        fetch.fetch_native_board("artificial_analysis", spec, load_config())


AA_MINIMAL_TABLE = """
<table><tr><th>Model</th><th>Artificial Analysis Intelligence Index</th></tr>
<tr><td>Model X</td><td>50</td></tr></table>
"""


def test_aa_version_check_reads_the_newest_mention_not_the_first_string(monkeypatch):
    """Historical notes may name older indexes before the current heading."""
    spec = load_board_config()["boards"]["artificial_analysis"]
    methodology = ("<p>History: the Intelligence Index v5.0 suite superseded v4.</p>"
                   f"<h2>Artificial Analysis Intelligence Index {_pinned_version()}</h2>")
    monkeypatch.setattr(fetch.base, "_get", lambda url, *a, **k: SimpleNamespace(
        text=methodology if "methodology" in url else AA_MINIMAL_TABLE))
    snap = fetch.fetch_native_board("artificial_analysis", spec, load_config())
    assert snap["board"] == "artificial_analysis"
    assert snap["rows"][0]["model"] == "Model X"


def test_aa_version_check_lists_the_versions_it_saw_on_a_bump(monkeypatch):
    spec = load_board_config()["boards"]["artificial_analysis"]
    monkeypatch.setattr(fetch.base, "_get", lambda url, *a, **k: SimpleNamespace(
        text=("<h2>Artificial Analysis Intelligence Index v5.2</h2>"
              if "methodology" in url else AA_MINIMAL_TABLE)))
    with pytest.raises(FetchError, match=f"not {re.escape(_pinned_version())}.*v5\\.2"):
        fetch.fetch_native_board("artificial_analysis", spec, load_config())


def test_aa_fetch_survives_an_unreadable_methodology_page(monkeypatch):
    """A methodology-page outage must not silence a live, parseable leaderboard."""
    spec = load_board_config()["boards"]["artificial_analysis"]

    def flaky(url, *a, **k):
        if "methodology" in url:
            raise FetchError(f"{url} -> HTTP 503")
        return SimpleNamespace(text=AA_MINIMAL_TABLE)

    monkeypatch.setattr(fetch.base, "_get", flaky)
    snap = fetch.fetch_native_board("artificial_analysis", spec, load_config())
    assert [row["model"] for row in snap["rows"]] == ["Model X"]
    assert "unreachable" in snap["notes"] and _pinned_version() in snap["notes"]


def test_aa_fetch_survives_a_methodology_page_without_version_tokens(monkeypatch):
    spec = load_board_config()["boards"]["artificial_analysis"]

    def moved(url, *a, **k):
        return SimpleNamespace(text="<p>Page redesigned; no version heading here.</p>"
                               if "methodology" in url else AA_MINIMAL_TABLE)

    monkeypatch.setattr(fetch.base, "_get", moved)
    snap = fetch.fetch_native_board("artificial_analysis", spec, load_config())
    assert snap["rows"][0]["model"] == "Model X"
    assert "no longer states an index version" in snap["notes"]


def test_truncated_arena_pagination_fails_instead_of_publishing_first_page(monkeypatch):
    from hierarchy.fetch import base
    pages = iter([{"rows": [{"row": {"model_name": "A"}}], "num_rows_total": 3},
                  {"rows": [], "num_rows_total": 3}])
    monkeypatch.setattr(base, "_get", lambda *a, **k: SimpleNamespace(json=lambda: next(pages)))
    with pytest.raises(FetchError, match="complete roster"):
        base._hf_rows(load_config(), "text_style_control", "latest")


def test_arena_filter_failure_fetches_every_unfiltered_page(monkeypatch):
    from hierarchy.fetch import base
    calls = []
    data = [{"category": "overall" if i % 2 == 0 else "coding", "model_name": f"M{i}",
             "rating": 1000, "leaderboard_publish_date": "2026-11-22"} for i in range(205)]

    def source(url, sources, params):
        calls.append((url, params.copy(), sources["defaults"].copy()))
        if url.endswith("/filter"):
            raise FetchError("filter HTTP 500")
        offset = params["offset"]
        return SimpleNamespace(json=lambda: {"rows": [{"row": row} for row in data[offset:offset + 100]],
                                             "num_rows_total": len(data)})

    monkeypatch.setattr(base, "_get", source)
    rows = base._hf_rows(load_config(), base.HF_STYLE_CONFIG, "latest", where=base._OVERALL_WHERE)
    values, date = base._arena_values_from_rows(rows)
    assert len(rows) == 205 and len(values) == 103 and date == "2026-11-22"
    assert [call[1]["offset"] for call in calls] == [0, 0, 100, 200]
    assert calls[0][2]["timeout_seconds"] == 5 and calls[0][2]["retries"] == 1
    assert all("where" not in call[1] for call in calls[1:])


def test_arena_fallback_rejects_incomplete_rows(monkeypatch):
    from hierarchy.fetch import base
    def source(url, sources, params):
        if url.endswith("/filter"):
            raise FetchError("filter timeout")
        return SimpleNamespace(json=lambda: {"rows": ([{"row": {"category": "overall"}}]
                                                       if params["offset"] == 0 else []),
                                             "num_rows_total": 2})
    monkeypatch.setattr(base, "_get", source)
    with pytest.raises(FetchError, match="complete roster"):
        base._hf_rows(load_config(), base.HF_STYLE_CONFIG, "latest", where=base._OVERALL_WHERE)


def test_arena_fallback_rejects_roster_change(monkeypatch):
    from hierarchy.fetch import base
    def source(url, sources, params):
        if url.endswith("/filter"):
            raise FetchError("filter unavailable")
        total = 2 if params["offset"] == 0 else 1
        return SimpleNamespace(json=lambda: {"rows": [{"row": {}}], "num_rows_total": total})
    monkeypatch.setattr(base, "_get", source)
    with pytest.raises(FetchError, match="roster changed"):
        base._hf_rows(load_config(), base.HF_STYLE_CONFIG, "latest", where=base._OVERALL_WHERE)


def test_large_roster_shrink_preserves_last_good_board(monkeypatch, tmp_path):
    snap = json.loads((BOARD_DIR / "2026-11-03/livebench.json").read_text())
    write_board_snapshot(snap, tmp_path)
    truncated = copy.deepcopy(snap)
    truncated["rows"] = truncated["rows"][:16]  # above min_rows, below the 80% guard
    def source(bid, *args):
        if bid == "livebench":
            return truncated
        raise FetchError("unavailable")
    monkeypatch.setattr(fetch, "fetch_native_board", source)
    written, failures = fetch.fetch_boards(load_config(), tmp_path, quiet=True)
    assert not written
    assert any("roster shrank" in reason for _, reason in failures)
    assert len(json.loads((tmp_path / "2026-11-03/livebench.json").read_text())["rows"]) == 32


def test_invalid_composite_snapshot_does_not_overwrite_valid_file(tmp_path):
    from hierarchy.fetch.base import write_snapshot
    valid = {"benchmark": "test", "as_of": "2026-01-01", "values": {"A": {"score": 10}}}
    path = write_snapshot(valid, tmp_path)
    before = path.read_bytes()
    invalid = copy.deepcopy(valid)
    invalid["values"]["A"]["score"] = float("nan")
    with pytest.raises(FetchError, match="Invalid snapshot"):
        write_snapshot(invalid, tmp_path)
    assert path.read_bytes() == before


def test_per_board_freshness_matches_publisher_cadence(tmp_path):
    """LiveBench warns at 28 days; AA keeps the default 14-day window."""
    specs = load_board_config()["boards"]
    fixtures = [
        ("livebench", "2026-11-11", "2026-11-26", None),
        ("terminal_bench", "2026-11-20", "2026-11-26", "Agent X"),
        ("artificial_analysis", None, "2026-11-26", None),
    ]
    for bid, published_at, observed_at, harness in fixtures:
        spec = specs[bid]
        rows = [
            {"model": f"Model {i}", "score": 50.0, **({"harness": harness} if harness else {})}
            for i in range(spec["min_rows"])
        ]
        write_board_snapshot(
            {
                "board": bid,
                "version": spec["version"],
                "source": spec.get("data_url") or spec["url"],
                "published_at": published_at,
                "observed_at": observed_at,
                "retrieval_method": "automatic_public_source",
                "scope": "Synthetic cadence fixture",
                "rows": rows,
            },
            tmp_path,
        )
    report = build_board_report(today=dt.date(2026, 12, 9), directory=tmp_path)
    # 2026-11-11 release is 28 days old: available under livebench's 28-day window,
    # while AA's 2026-11-24 snapshot (15 days) is stale under the default 14.
    assert report["boards"]["livebench"]["status"] == "available"
    assert report["boards"]["livebench"]["freshness"]["warn_after_days"] == 28
    # AA's snapshot carries no published date (observed 2026-11-26); Terminal-Bench's
    # published_at 2026-11-20 is 19 days old: stale under the default 14-day window.
    assert report["boards"]["terminal_bench"]["status"] == "stale"
    assert report["boards"]["terminal_bench"]["freshness"]["warn_after_days"] == 14
    assert report["boards"]["artificial_analysis"]["status"] == "available"


def test_invalid_per_board_freshness_window_is_rejected(monkeypatch, tmp_path):
    import yaml
    from hierarchy import boards as boards_module
    for path in (CONFIG_DIR / "leaderboards.yaml", CONFIG_DIR / "models.yaml"):
        shutil.copy(path, tmp_path / path.name)
    cfg = yaml.safe_load((tmp_path / "leaderboards.yaml").read_text())
    cfg["boards"]["livebench"]["freshness"] = {"warn_after_days": 90, "expire_after_days": 28}
    (tmp_path / "leaderboards.yaml").write_text(yaml.safe_dump(cfg))
    monkeypatch.setattr(boards_module, "CONFIG_DIR", tmp_path)
    with pytest.raises(ValueError, match="freshness window"):
        load_board_config()


def test_reviewed_arena_conflict_is_visible_and_order_independent(monkeypatch):
    common = dict(category="overall", leaderboard_publish_date="2026-12-18")
    a = dict(common, model_name="Qwen3.8-27B", rank=112, vote_count=563,
             rating=1436.7242653196174, rating_lower=1412.0448097435076,
             rating_upper=1461.4037208957272)
    b = dict(common, model_name="Qwen3.8-27B", rank=117, vote_count=41080,
             rating=1434.815483973895, rating_lower=1430.5114804632651,
             rating_upper=1439.1194874845248)
    rows = [b, dict(common, model_name="Other", rating=1400), a]
    monkeypatch.setattr(fetch.base, "_hf_rows", lambda *args, **kwargs: rows)
    spec = load_board_config()["boards"]["arena_text"]
    snap = fetch.fetch_native_board("arena_text", spec, load_config())
    assert [r["model"] for r in snap["rows"]] == ["Other"]
    rows.reverse()
    raw = fetch.base.fetch_lm_arena({}, load_config())
    assert list(raw["values"]) == ["Other"]
    assert snap["notes"] in raw["qualification"]
    assert "563 votes" in snap["notes"] and "41080 votes" in snap["notes"]
    # The December 24 pair was reviewed separately, so it is excluded with its own evidence.
    a.update(leaderboard_publish_date="2026-12-24", rank=115, vote_count=559,
             rating=1437.6061251109522, rating_lower=1412.7768896189575,
             rating_upper=1462.4353606029472)
    b.update(leaderboard_publish_date="2026-12-24", rank=121, vote_count=40955,
             rating=1434.983291094032, rating_lower=1430.683881098237,
             rating_upper=1439.2827010898272)
    raw = fetch.base.fetch_lm_arena({}, load_config())
    assert list(raw["values"]) == ["Other"]
    assert "2026-12-24" in raw["qualification"] and "40955 votes" in raw["qualification"]
    # A changed conflict was never reviewed.
    a["rating"] += 1
    with pytest.raises(FetchError, match="duplicate"):
        fetch.base.fetch_lm_arena({}, load_config())
    rows.remove(a)
    assert "Qwen3.8-27B" in fetch.base.fetch_lm_arena({}, load_config())["values"]


def test_reviewed_livebench_roster_requires_release_and_scored_identities():
    from hierarchy.boards import digest

    spec = {"reviewed_rosters": {"20261216": {"scored": 2, "digest": digest(["A", "B"])}}}
    snap = {"release_id": "20261216", "rows": [{"model": "B", "score": 4},
                                               {"model": "A", "score": 0}]}
    assert fetch._reviewed_roster(snap, spec)
    assert not fetch._reviewed_roster(dict(snap, release_id="20261217"), spec)
    snap["rows"][0]["model"] = "C"
    with pytest.raises(FetchError, match="identities"):
        fetch._reviewed_roster(snap, spec)
    snap["rows"][0]["score"] = None
    with pytest.raises(FetchError, match="Incomplete"):
        fetch._reviewed_roster(snap, spec)
