"""Snapshot deduplication and retention pruning tests."""

from __future__ import annotations

import copy
import datetime as dt
import json

from hierarchy import cli
from hierarchy.boards import load_board_config, write_board_snapshot
from hierarchy.config import load_config
from hierarchy.fetch import base as fetch_base
from hierarchy.fetch import boards as fetch_boards_mod
from hierarchy.fetch.base import FetchError, write_snapshot
from hierarchy.prune import prune_all, prune_board_snapshots, prune_raw_snapshots


def _board_snap(
    bid: str,
    spec: dict,
    *,
    observed_at: str,
    published_at: str | None = None,
    version: str | None = None,
    score_bump: float = 0.0,
    evidence_file: str | None = None,
) -> dict:
    harness = {"harness": "Agent X"} if bid == "terminal_bench" else {}
    rows = [
        {"model": f"Model {i}", "score": 50.0 + score_bump, **harness}
        for i in range(spec["min_rows"])
    ]
    snap = {
        "board": bid,
        "version": version or spec["version"],
        "source": spec.get("data_url") or spec["url"],
        "published_at": published_at,
        "observed_at": observed_at,
        "retrieval_method": "automatic_public_source",
        "scope": "Test fixture",
        "rows": rows,
    }
    if evidence_file:
        snap["evidence_file"] = evidence_file
    return snap


def test_fetch_boards_skips_duplicate_writes_for_unchanged_published_boards(monkeypatch, tmp_path):
    cfg = load_config()
    specs = load_board_config()["boards"]

    initial_lb = _board_snap(
        "livebench", specs["livebench"], observed_at="2026-11-24", published_at="2026-11-11"
    )
    initial_aa = _board_snap(
        "artificial_analysis", specs["artificial_analysis"], observed_at="2026-11-24", published_at=None
    )
    write_board_snapshot(initial_lb, tmp_path)
    write_board_snapshot(initial_aa, tmp_path)

    def fake_fetch(bid, spec, _cfg):
        if bid == "livebench":
            # Same published release, scraped a day later.
            return _board_snap(
                "livebench", spec, observed_at="2026-11-25", published_at="2026-11-11"
            )
        if bid == "artificial_analysis":
            # No published_at: freshness relies on observed_at, so a new day must write.
            return _board_snap(
                "artificial_analysis", spec, observed_at="2026-11-25", published_at=None
            )
        raise FetchError("offline in test")

    monkeypatch.setattr(fetch_boards_mod, "fetch_native_board", fake_fetch)
    written, failures = fetch_boards_mod.fetch_boards(cfg, tmp_path, quiet=True)

    assert [bid for bid, _, _ in written] == ["artificial_analysis"]
    assert len(failures) == 2
    assert not (tmp_path / "2026-11-25" / "livebench.json").exists()
    assert (tmp_path / "2026-11-24" / "livebench.json").exists()
    assert (tmp_path / "2026-11-25" / "artificial_analysis.json").exists()

    statuses = json.loads((tmp_path / "fetch_status.json").read_text())
    assert statuses["livebench"]["status"] == "ok"
    assert statuses["artificial_analysis"]["status"] == "ok"


def test_fetch_all_skips_unchanged_raw_snapshots(monkeypatch, tmp_path):
    cfg = copy.deepcopy(load_config())
    cfg.sources = {
        "sources": {
            "gpqa_diamond": {
                "role": "scored",
                "kind": "json_url",
                "url": "https://example.test/gpqa.json",
            }
        }
    }
    write_snapshot(
        {"benchmark": "gpqa_diamond", "as_of": "2026-09-01", "values": {"Model A": {"score": 78.5}}},
        tmp_path,
    )
    monkeypatch.setattr(
        fetch_base,
        "ADAPTERS",
        {
            **fetch_base.ADAPTERS,
            "json_url": lambda _src, _cfg: {
                "benchmark": "gpqa_diamond",
                "as_of": "2026-09-02",
                "values": {"Model A": {"score": 78.5}},
            },
        },
    )
    written, failures = fetch_base.fetch_all(cfg, quiet=True, raw_dir=tmp_path)
    assert written == []
    assert failures == []
    assert not (tmp_path / "2026-09-02" / "gpqa_diamond.json").exists()


def test_prune_board_snapshots_retains_anchors_archives_and_active_only(tmp_path):
    board_cfg = load_board_config()
    specs = board_cfg["boards"]
    today = dt.date(2026, 12, 4)

    # Pinned methodology baseline (2026-10-28/arena_text)
    write_board_snapshot(
        _board_snap("arena_text", specs["arena_text"], observed_at="2026-10-28", published_at="2026-10-28"),
        tmp_path,
    )
    # Duplicate unchanged published_at scrapes: 11-23..11-25 -> keep earliest (11-23)
    for obs in ("2026-11-23", "2026-11-24", "2026-11-25"):
        write_board_snapshot(
            _board_snap("arena_text", specs["arena_text"], observed_at=obs, published_at="2026-11-22"),
            tmp_path,
        )

    # Evidence-linked v5.0 + retired v5.0.1 + three daily v5.0.2 AA snapshots
    write_board_snapshot(
        _board_snap(
            "artificial_analysis",
            specs["artificial_analysis"],
            observed_at="2026-11-03",
            version="Intelligence Index v5.0",
            evidence_file="data/evidence/2026-11-03/artificial_analysis.csv",
        ),
        tmp_path,
    )
    write_board_snapshot(
        _board_snap(
            "artificial_analysis",
            specs["artificial_analysis"],
            observed_at="2026-11-20",
            version="Intelligence Index v5.0.1",
            score_bump=1.0,
        ),
        tmp_path,
    )
    write_board_snapshot(
        _board_snap(
            "artificial_analysis",
            specs["artificial_analysis"],
            observed_at="2026-11-24",
            version="Intelligence Index v5.0.1",
            score_bump=2.0,
        ),
        tmp_path,
    )
    for idx, obs in enumerate(("2026-12-02", "2026-12-03", "2026-12-04")):
        write_board_snapshot(
            _board_snap(
                "artificial_analysis",
                specs["artificial_analysis"],
                observed_at=obs,
                score_bump=float(idx),
            ),
            tmp_path,
        )

    (tmp_path / "fetch_status.json").write_text('{"arena_text": {"status": "ok"}}\n')

    preview = prune_board_snapshots(tmp_path, board_cfg, today=today, dry_run=True)
    assert len(preview["removed"]) == 5
    # Dry-run must not unlink anything.
    assert (tmp_path / "2026-11-25" / "arena_text.json").exists()

    applied = prune_board_snapshots(tmp_path, board_cfg, today=today, dry_run=False)
    assert applied["removed"] == preview["removed"]
    assert (tmp_path / "fetch_status.json").exists()
    assert (tmp_path / "2026-10-28" / "arena_text.json").exists()
    assert (tmp_path / "2026-11-23" / "arena_text.json").exists()
    assert not (tmp_path / "2026-11-25").exists()
    assert (tmp_path / "2026-11-03" / "artificial_analysis.json").exists()
    assert (tmp_path / "2026-11-24" / "artificial_analysis.json").exists()
    assert not (tmp_path / "2026-11-20").exists()
    assert (tmp_path / "2026-12-04" / "artificial_analysis.json").exists()
    assert not (tmp_path / "2026-12-02").exists()
    assert not (tmp_path / "2026-12-03").exists()


def test_prune_board_snapshots_never_deletes_board_without_valid_current(tmp_path):
    board_cfg = load_board_config()
    bad_dir = tmp_path / "2026-11-10"
    bad_dir.mkdir(parents=True)
    bad_file = bad_dir / "livebench.json"
    bad_file.write_text('{"board": "livebench", "rows": []}\n')

    res = prune_board_snapshots(tmp_path, board_cfg, today=dt.date(2026, 12, 4))
    assert bad_file.exists()
    assert res["removed"] == []


def test_prune_raw_snapshots_drops_superseded_and_context_files(tmp_path):
    cfg = load_config()
    write_snapshot(
        {"benchmark": "swebench_verified", "as_of": "2026-02-26", "values": {"A": {"score": 40.0}}},
        tmp_path,
    )
    write_snapshot(
        {"benchmark": "swebench_verified", "as_of": "2026-09-01", "values": {"A": {"score": 65.0}}},
        tmp_path,
    )
    write_snapshot(
        {"benchmark": "openrouter_usage", "as_of": "2026-11-03", "values": {"A": {"score": 12.0}}},
        tmp_path,
    )

    res = prune_raw_snapshots(tmp_path, cfg)
    assert len(res["removed"]) == 2
    assert (tmp_path / "2026-09-01" / "swebench_verified.json").exists()
    assert not (tmp_path / "2026-02-26").exists()
    assert not (tmp_path / "2026-11-03").exists()


def test_committed_repository_has_no_unpruned_snapshot_garbage(capsys):
    assert cli.main(["prune", "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert "0 snapshot(s) and 0 empty director(ies) would be removed" in out
    summary = prune_all(dry_run=True)
    assert summary["removed"] == []
    assert summary["removed_dirs"] == []
