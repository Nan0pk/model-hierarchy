"""CLI: python -m hierarchy <command> (see README for the full guide)."""

from __future__ import annotations

import argparse
import sys

from . import METHOD_VERSION
from .config import ConfigError, DEMO_DIR, OUTPUT_DIR, ROOT, load_config, methodology_version
from .data import load_manual_csv, load_snapshots, merge_snapshots, to_matrix, today
from .fetch import fetch_all
from .fetch.base import ADAPTERS
from .fetch.boards import fetch_boards
from .boards import load_board_config, build_board_report, write_board_outputs, board_markdown
from .pipeline import compute, tree_text
from .prune import prune_all
from .render import BOARD_MARKERS, DEMO_MARKERS, README_MARKERS, markdown_table, update_readme, write_outputs
from .subscriptions import (
    SUBSCRIPTION_MARKERS,
    build_subscription_report,
    load_subscription_config,
    subscription_markdown,
    write_subscription_outputs,
)


def cmd_validate(args) -> int:
    try:
        cfg = load_config()
    except ConfigError as exc:
        print(f"config ERROR: {exc}", file=sys.stderr)
        return 1
    print(f"config OK — methodology v{cfg.version}, config_hash {cfg.config_hash()}")
    print("pillars   : " + ", ".join(f"{pid}={w:.2f}" for pid, w in cfg.pillar_weights.items()))
    print(f"benchmarks: {len(cfg.bench_ids())} registered, weights sum "
          f"{sum(cfg.bench_weight(b) for b in cfg.bench_ids()):.2f}")
    for bid in cfg.bench_ids():
        b = cfg.benchmarks[bid]
        alias = f" (alias_of {b['alias_of']})" if b.get("alias_of") else ""
        print(f"  {bid:<24} {b['pillar']:<20} w={b['weight']:.2f} norm={b['normalization']}{alias}")
    active = [
        sid for sid, source in cfg.sources.get("sources", {}).items()
        if source.get("role", "scored") == "scored" and source.get("kind") in ADAPTERS
    ]
    manual = [
        sid for sid, source in cfg.sources.get("sources", {}).items()
        if source.get("role", "scored") == "scored" and source.get("kind") == "manual"
    ]
    print(f"automatic sources: {', '.join(active) or 'none'}")
    print(f"manual-only sources: {', '.join(manual) or 'none'}")
    try:
        for bid, spec in load_board_config()["boards"].items():
            print(f"native board: {bid} — {spec['version']} ({spec['kind']})")
    except ValueError as exc:
        print(f"board config ERROR: {exc}", file=sys.stderr)
        return 1
    try:
        sub_cfg = load_subscription_config()
        print(f"subscriptions: {len(sub_cfg['providers'])} providers, "
              f"{len(sub_cfg['providers']['opencode_go']['models'])} OpenCode Go models")
    except ValueError as exc:
        print(f"subscription config ERROR: {exc}", file=sys.stderr)
        return 1
    stated = methodology_version()
    if stated and stated != METHOD_VERSION:
        print(f"version ERROR: METHODOLOGY.md states v{stated} but the code implements "
              f"v{METHOD_VERSION} — align hierarchy.METHOD_VERSION or the doc heading", file=sys.stderr)
        return 1
    return 0


def cmd_boards(args) -> int:
    report = build_board_report()
    path = write_board_outputs(report)
    update_readme(ROOT / "README.md", board_markdown(report), BOARD_MARKERS)
    print(f"Source-native rankings: {sum(b['n_scored'] for b in report['boards'].values())} "
          f"scored entries across {len(report['boards'])} boards -> {path.relative_to(ROOT)}")
    for issue in report["validation_issues"]:
        print(f"snapshot warning: {issue}", file=sys.stderr)
    return 0


def _run_matrix(raw, sigma, as_of, cfg, demo: bool, reps=None, name_map=None, source_info=None) -> int:
    result = compute(raw, sigma, as_of, cfg, demo=demo, reps=reps, name_map=name_map, source_info=source_info)
    json_path, csv_path = write_outputs(result, OUTPUT_DIR, demo=demo)
    table = markdown_table(result)
    readme = ROOT / "README.md"
    markers = DEMO_MARKERS if demo else README_MARKERS
    if update_readme(readme, table, markers):
        print(f"README.md section updated")
    print(tree_text(result))
    print(f"\nwrote {json_path.relative_to(ROOT)} and {csv_path.relative_to(ROOT)}")
    return 0


def cmd_demo(args) -> int:
    cfg = load_config()
    snaps = load_manual_csv(DEMO_DIR / "scores.csv")
    for snap in snaps.values():  # keep the demo evergreen: re-date to today
        snap["as_of"] = today()
        for entry in snap["values"].values():
            entry["as_of"] = today()
    raw, sigma, as_of, skipped, name_map, source_info = to_matrix(snaps, cfg)
    if skipped:
        print(f"demo CSV: skipping unregistered benchmarks: {sorted(skipped)}")
    return _run_matrix(raw, sigma, as_of, cfg, demo=True, reps=args.reps, name_map=name_map, source_info=source_info)


def _drop_unscored_sources(cfg, snapshots: dict) -> dict:
    """Context/mirror/optional sources are never composite inputs (§4).

    Dropping them before to_matrix keeps the 'skipping unregistered benchmarks'
    warning meaningful: it should fire only for genuinely unknown benchmark ids.
    """
    roles = cfg.sources.get("sources", {})
    return {bid: snap for bid, snap in snapshots.items()
            if (roles.get(bid) or {}).get("role", "scored") == "scored"}


def cmd_aggregate(args) -> int:
    cmd_boards(args)
    cfg = load_config()
    snaps = _drop_unscored_sources(cfg, merge_snapshots(load_snapshots(), load_manual_csv()))
    raw, sigma, as_of, skipped, name_map, source_info = to_matrix(snaps, cfg)
    if skipped:
        print(f"skipping unregistered benchmarks: {sorted(skipped)}")
    return _run_matrix(raw, sigma, as_of, cfg, demo=False, reps=args.reps, name_map=name_map, source_info=source_info)


def cmd_fetch(args) -> int:
    cfg = load_config()
    written, failures = fetch_all(cfg, allow_missing=True)
    native_written, native_failures = fetch_boards(cfg)
    written += native_written
    failures += native_failures
    print(f"fetch done: {len(written)} written, {len(failures)} failed (see messages above).")
    if written:
        pruned = prune_all()
        if pruned["removed"]:
            print(
                f"prune done: removed {len(pruned['removed'])} superseded snapshot(s) "
                f"({pruned['bytes_freed'] / 1024:.1f} KiB freed)"
            )
    if failures and not args.allow_missing:
        return 1
    return 0


def cmd_prune(args) -> int:
    summary = prune_all(keep=args.keep, dry_run=args.dry_run)
    prefix = "prune (dry-run)" if args.dry_run else "prune"
    print(
        f"{prefix}: {len(summary['removed'])} snapshot(s) and {len(summary['removed_dirs'])} "
        f"empty director(ies) {'would be ' if args.dry_run else ''}removed "
        f"({summary['bytes_freed'] / 1024:.1f} KiB), {summary['kept_count']} retained"
    )
    if args.dry_run:
        for rel in summary["removed"]:
            print(f"  - {rel}")
    return 0


def cmd_run(args) -> int:
    status = cmd_fetch(argparse.Namespace(allow_missing=not getattr(args, "strict", False)))
    result = cmd_aggregate(argparse.Namespace(reps=args.reps))
    return status or result


def cmd_subscriptions(args) -> int:
    report = build_subscription_report()
    json_path, csv_path = write_subscription_outputs(report, OUTPUT_DIR)
    update_readme(ROOT / "README.md", subscription_markdown(report), SUBSCRIPTION_MARKERS)
    total_models = sum(len(p["models"]) for p in report["providers"].values())
    print(f"Subscription routing: {len(report['providers'])} providers, {total_models} model offerings -> "
          f"{json_path.relative_to(ROOT)} and {csv_path.relative_to(ROOT)}")
    return 0


def cmd_render(args) -> int:
    cmd_boards(args)
    cmd_subscriptions(args)
    import json
    load_config()
    path = OUTPUT_DIR / "leaderboard.json"
    if not path.exists():
        print(f"{path} does not exist — run `python -m hierarchy aggregate` first.")
        return 1
    result = json.loads(path.read_text())
    result.setdefault("tiers", {})
    table = markdown_table(result)
    if update_readme(ROOT / "README.md", table, README_MARKERS):
        print("README.md leaderboard section re-rendered")
    else:
        print("README.md already up to date")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="hierarchy", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("validate", help="check config ↔ methodology consistency")
    sub.add_parser("boards", help="publish source-native rankings from retained snapshots (offline)")
    sub.add_parser("subscriptions", help="join coding subscriptions to Atlas & native boards (offline)")

    d = sub.add_parser("demo", help="end-to-end run on bundled synthetic demo data")
    d.add_argument("--reps", type=int, default=None, help="override bootstrap reps")

    a = sub.add_parser("aggregate", help="aggregate latest snapshots + manual CSV")
    a.add_argument("--reps", type=int, default=None, help="override bootstrap reps")
    sub.add_parser("render", help="re-render README from output/leaderboard.json")

    f = sub.add_parser("fetch", help="run fetch adapters (soft-fail per source)")
    mode = f.add_mutually_exclusive_group()
    mode.add_argument("--allow-missing", dest="allow_missing", action="store_true", default=True,
                      help="retain last valid snapshots when sources fail (default)")
    mode.add_argument("--strict", dest="allow_missing", action="store_false",
                      help="exit nonzero if any automatic source fails")

    r = sub.add_parser("run", help="fetch + aggregate (the daily job)")
    r.add_argument("--reps", type=int, default=None, help="override bootstrap reps")
    r.add_argument("--strict", action="store_true", help="exit nonzero on any refresh failure")

    pr = sub.add_parser("prune", help="compact duplicate and superseded snapshots")
    pr.add_argument("--keep", type=int, default=1,
                    help="distinct valid snapshots to retain per active board/benchmark (default: 1)")
    pr.add_argument("--dry-run", action="store_true", help="preview removable snapshots without deleting")

    args = p.parse_args(argv)
    return {
        "validate": cmd_validate,
        "boards": cmd_boards,
        "subscriptions": cmd_subscriptions,
        "demo": cmd_demo,
        "aggregate": cmd_aggregate,
        "fetch": cmd_fetch,
        "prune": cmd_prune,
        "render": cmd_render,
        "run": cmd_run,
    }[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
