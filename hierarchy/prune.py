"""Snapshot retention and deduplication for native boards and raw benchmarks.

Daily refreshes should keep the repository's working tree O(sources), not
O(days * sources), while preserving every provenance anchor:
- Active latest valid snapshot(s) per configured native board and scored raw
  benchmark (`keep` distinct payloads, default 1).
- Audited transcription snapshots carrying `evidence_file` and the methodology's
  pinned v2.0 baseline (`2026-10-28/arena_text.json`).
- One final archive snapshot per retired metric version in `previous_versions`
  so version migrations remain auditable offline without keeping daily copies.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import re
from pathlib import Path

from .boards import BOARD_DIR, digest, load_board_config, validate_snapshot
from .config import Config, DATA_DIR, ROOT, load_config
from .data import _valid_date

RAW_DIR = DATA_DIR / "raw"

DATE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Methodology v2.0.0 baseline cited in METHODOLOGY.md §3 and
# data/evidence/2026-11-03/README.md.
PINNED_BOARD_SNAPSHOTS: frozenset[tuple[str, str]] = frozenset({
    ("2026-10-28", "arena_text"),
})


def board_payload_digest(snap: dict) -> str:
    """Content digest of a native board snapshot ignoring scrape timestamp."""
    return digest({k: v for k, v in snap.items() if k != "observed_at"})


def raw_payload_digest(snap: dict) -> str:
    """Content digest of a composite raw snapshot ignoring scrape date."""
    canonical = json.dumps(
        {k: v for k, v in snap.items() if k != "as_of"},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()[:12]


def _rel(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def _iso_or_min(value: str | None) -> dt.date:
    if not value:
        return dt.date.min
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except ValueError:
        return dt.date.min


def _remove_empty_date_dirs(directory: Path, *, dry_run: bool) -> list[str]:
    removed_dirs: list[str] = []
    if not directory.exists():
        return removed_dirs
    for sub in sorted(directory.iterdir()):
        if not sub.is_dir() or not DATE_DIR_RE.match(sub.name):
            continue
        if not any(sub.iterdir()):
            removed_dirs.append(_rel(sub))
            if not dry_run:
                sub.rmdir()
    return removed_dirs


def prune_board_snapshots(
    directory: Path = BOARD_DIR,
    cfg: dict | None = None,
    *,
    keep_per_board: int = 1,
    today: dt.date | None = None,
    dry_run: bool = False,
) -> dict:
    """Prune duplicate and superseded native leaderboard snapshots."""
    if keep_per_board < 1:
        raise ValueError("keep_per_board must be >= 1")
    cfg = cfg or load_board_config()
    boards_spec = cfg.get("boards", {})
    if not directory.exists():
        return {"kept": [], "removed": [], "removed_dirs": [], "bytes_freed": 0}

    records: list[dict] = []
    for day_dir in sorted(p for p in directory.iterdir() if p.is_dir() and DATE_DIR_RE.match(p.name)):
        dir_date = _iso_or_min(day_dir.name)
        for path in sorted(day_dir.glob("*.json")):
            size = path.stat().st_size
            rec: dict = {
                "path": path,
                "day": day_dir.name,
                "dir_date": dir_date,
                "stem": path.stem,
                "size": size,
                "valid": False,
                "pinned_reason": None,
            }
            if (day_dir.name, path.stem) in PINNED_BOARD_SNAPSHOTS:
                rec["pinned_reason"] = "pinned_baseline"
            try:
                snap = json.loads(path.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                records.append(rec)
                continue
            if not isinstance(snap, dict):
                records.append(rec)
                continue

            bid = snap.get("board") or path.stem
            rec["board"] = bid
            rec["version"] = snap.get("version")
            rec["published_at"] = snap.get("published_at")
            rec["observed_at"] = snap.get("observed_at")
            rec["payload_digest"] = board_payload_digest(snap)
            if snap.get("evidence_file"):
                rec["pinned_reason"] = "evidence_file"

            spec = boards_spec.get(bid)
            if spec is not None:
                prev_versions = set(spec.get("previous_versions", []))
                if snap.get("version") == spec["version"]:
                    try:
                        validate_snapshot(snap, bid, spec, today=today)
                        pub_date = _iso_or_min(snap.get("published_at"))
                        obs_date = _iso_or_min(snap.get("observed_at"))
                        ref_date = pub_date if snap.get("published_at") else obs_date
                        rec["valid"] = True
                        rec["status_kind"] = "current"
                        rec["sort_key"] = (ref_date, obs_date, dir_date)
                    except ValueError:
                        rec["status_kind"] = "invalid"
                elif snap.get("version") in prev_versions:
                    # Validate structural integrity against its own retired version string.
                    retired_spec = {**spec, "version": snap["version"]}
                    try:
                        validate_snapshot(snap, bid, retired_spec, today=today)
                        pub_date = _iso_or_min(snap.get("published_at"))
                        obs_date = _iso_or_min(snap.get("observed_at"))
                        ref_date = pub_date if snap.get("published_at") else obs_date
                        rec["valid"] = True
                        rec["status_kind"] = "retired_version"
                        rec["sort_key"] = (ref_date, obs_date, dir_date)
                    except ValueError:
                        rec["status_kind"] = "invalid"
                else:
                    rec["status_kind"] = "unknown_version"
            else:
                rec["status_kind"] = "unregistered_board"
            records.append(rec)

    keep_paths: dict[Path, str] = {}

    # 1. Always keep pinned baseline and evidence-backed snapshots.
    for rec in records:
        if rec["pinned_reason"]:
            keep_paths[rec["path"]] = rec["pinned_reason"]

    # 2. Keep active current-version snapshot(s) per configured board,
    #    collapsing identical-payload daily scrapes first.
    for bid in boards_spec:
        current = [
            r for r in records
            if r.get("board") == bid and r.get("status_kind") == "current" and r["valid"]
        ]
        if not current:
            # Safety guard: if a board has no valid current snapshot, do not
            # delete its remaining files automatically.
            for r in records:
                if r.get("board") == bid or r["stem"] == bid:
                    keep_paths.setdefault(r["path"], "no_valid_replacement")
            continue

        by_digest: dict[str, list[dict]] = {}
        for r in current:
            by_digest.setdefault(r["payload_digest"], []).append(r)

        representatives: list[dict] = []
        for group in by_digest.values():
            group_sorted = sorted(group, key=lambda r: r["sort_key"])
            # Boards with an upstream publication date derive freshness from
            # published_at, so the earliest observation of an unchanged release
            # is canonical; observed_at-freshness boards need the latest check.
            if any(r.get("published_at") for r in group_sorted):
                rep = next((r for r in group_sorted if r["path"] in keep_paths), group_sorted[0])
            else:
                rep = group_sorted[-1]
            representatives.append(rep)

        representatives.sort(key=lambda r: r["sort_key"], reverse=True)
        for idx, rep in enumerate(representatives[:keep_per_board]):
            reason = "active_current" if idx == 0 else f"recent_backup_{idx}"
            keep_paths.setdefault(rep["path"], reason)

    # 3. Keep at most one canonical archive per retired metric version in
    #    previous_versions (reusing an already-kept evidence snapshot if present).
    for bid, spec in boards_spec.items():
        for retired_ver in spec.get("previous_versions", []):
            candidates = [
                r for r in records
                if r.get("board") == bid
                and r.get("status_kind") == "retired_version"
                and r.get("version") == retired_ver
                and r["valid"]
            ]
            if not candidates:
                continue
            already_kept = [r for r in candidates if r["path"] in keep_paths]
            if already_kept:
                continue
            latest_retired = max(candidates, key=lambda r: r["sort_key"])
            keep_paths[latest_retired["path"]] = f"retired_archive:{retired_ver}"

    kept: list[dict] = []
    removed: list[str] = []
    bytes_freed = 0

    for rec in records:
        path = rec["path"]
        if path in keep_paths:
            kept.append({"path": _rel(path), "reason": keep_paths[path]})
        else:
            removed.append(_rel(path))
            bytes_freed += rec["size"]
            if not dry_run:
                path.unlink()

    removed_dirs = _remove_empty_date_dirs(directory, dry_run=dry_run)
    if dry_run and directory.exists():
        removed_set = set(removed)
        removed_dirs = []
        for sub in sorted(directory.iterdir()):
            if not sub.is_dir() or not DATE_DIR_RE.match(sub.name):
                continue
            remaining = [p for p in sub.iterdir() if _rel(p) not in removed_set]
            if not remaining:
                removed_dirs.append(_rel(sub))

    return {
        "kept": kept,
        "removed": removed,
        "removed_dirs": removed_dirs,
        "bytes_freed": bytes_freed,
    }


def prune_raw_snapshots(
    directory: Path = RAW_DIR,
    cfg: Config | None = None,
    *,
    keep_per_benchmark: int = 1,
    dry_run: bool = False,
) -> dict:
    """Prune duplicate, superseded, and non-scored legacy snapshots in data/raw."""
    if keep_per_benchmark < 1:
        raise ValueError("keep_per_benchmark must be >= 1")
    cfg = cfg or load_config()
    if not directory.exists():
        return {"kept": [], "removed": [], "removed_dirs": [], "bytes_freed": 0}

    sources_cfg = cfg.sources.get("sources", {})
    allowed_benchmarks = {
        bid for bid in cfg.bench_ids()
        if (sources_cfg.get(bid) or {}).get("role", "scored") == "scored"
    } | {
        sid for sid, src in sources_cfg.items()
        if src.get("role") == "optional" and src.get("enabled")
    }

    records: list[dict] = []
    for day_dir in sorted(p for p in directory.iterdir() if p.is_dir() and DATE_DIR_RE.match(p.name)):
        dir_date = _iso_or_min(day_dir.name)
        for path in sorted(day_dir.glob("*.json")):
            size = path.stat().st_size
            rec: dict = {
                "path": path,
                "day": day_dir.name,
                "dir_date": dir_date,
                "size": size,
                "valid": False,
            }
            try:
                snap = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(snap, dict):
                    raise ValueError("snapshot must be a mapping")
                bid = snap["benchmark"]
                _valid_date(snap.get("as_of"))
                values = snap.get("values")
                if not isinstance(values, dict) or not values:
                    raise ValueError("snapshot values must be a non-empty mapping")
                for entry in values.values():
                    score = entry["score"] if isinstance(entry, dict) else entry
                    if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(score):
                        raise ValueError("non-finite score")
                as_of = _iso_or_min(snap.get("as_of")) or dir_date
                rec.update(
                    valid=True,
                    benchmark=bid,
                    allowed=bid in allowed_benchmarks,
                    payload_digest=raw_payload_digest(snap),
                    sort_key=(as_of, dir_date),
                )
            except (ValueError, OSError, KeyError, TypeError):
                pass
            records.append(rec)

    keep_paths: dict[Path, str] = {}
    for bid in sorted(allowed_benchmarks):
        candidates = [r for r in records if r["valid"] and r.get("benchmark") == bid]
        if not candidates:
            continue
        by_digest: dict[str, list[dict]] = {}
        for r in candidates:
            by_digest.setdefault(r["payload_digest"], []).append(r)
        representatives = [
            min(group, key=lambda r: r["sort_key"])
            for group in by_digest.values()
        ]
        representatives.sort(key=lambda r: r["sort_key"], reverse=True)
        for idx, rep in enumerate(representatives[:keep_per_benchmark]):
            reason = "active_current" if idx == 0 else f"recent_backup_{idx}"
            keep_paths[rep["path"]] = reason

    kept: list[dict] = []
    removed: list[str] = []
    bytes_freed = 0
    for rec in records:
        path = rec["path"]
        if path in keep_paths:
            kept.append({"path": _rel(path), "reason": keep_paths[path]})
        else:
            removed.append(_rel(path))
            bytes_freed += rec["size"]
            if not dry_run:
                path.unlink()

    removed_dirs = _remove_empty_date_dirs(directory, dry_run=dry_run)
    if dry_run and directory.exists():
        removed_set = set(removed)
        removed_dirs = []
        for sub in sorted(directory.iterdir()):
            if not sub.is_dir() or not DATE_DIR_RE.match(sub.name):
                continue
            remaining = [p for p in sub.iterdir() if _rel(p) not in removed_set]
            if not remaining:
                removed_dirs.append(_rel(sub))

    return {
        "kept": kept,
        "removed": removed,
        "removed_dirs": removed_dirs,
        "bytes_freed": bytes_freed,
    }


def prune_all(
    *,
    board_dir: Path = BOARD_DIR,
    raw_dir: Path = RAW_DIR,
    keep: int = 1,
    today: dt.date | None = None,
    dry_run: bool = False,
) -> dict:
    """Run retention pruning across both data/leaderboards and data/raw."""
    boards = prune_board_snapshots(
        board_dir, keep_per_board=keep, today=today, dry_run=dry_run
    )
    raw = prune_raw_snapshots(
        raw_dir, keep_per_benchmark=keep, dry_run=dry_run
    )
    return {
        "boards": boards,
        "raw": raw,
        "kept_count": len(boards["kept"]) + len(raw["kept"]),
        "removed": boards["removed"] + raw["removed"],
        "removed_dirs": boards["removed_dirs"] + raw["removed_dirs"],
        "bytes_freed": boards["bytes_freed"] + raw["bytes_freed"],
    }
