# pyright: reportMissingImports=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportAny=false
# (pyarrow and fsspec are not backend dependencies, so the type checker cannot see them)
"""Download a few columns of the whole Gaia DR4 source table (about 2 billion rows).

ESA publishes gaia_source as ~2,800 Parquet files, 580 GB in all. Parquet keeps
each column apart and the server honours byte ranges, so only the columns named
here are transferred: roughly a tenth of the bytes.

Needs pyarrow, fsspec and aiohttp, which the backend itself does not:

    uv venv /tmp/dr4 && uv pip install --python /tmp/dr4/bin/python pyarrow fsspec aiohttp
    /tmp/dr4/bin/python scripts/fetch_dr4_columns.py ~/data/gaia_dr4

Safe to stop and rerun: finished files are skipped, and a file is only renamed
into place once it is complete. The region=/sector layout of the archive is kept.
"""

import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import fsspec
import pyarrow.parquet as pq

BASE: str = "https://cdn.gea.esac.esa.int/Gaia/gdr4/GaiaSource"
COLUMNS: list[str] = ["source_id", "ra", "dec", "parallax", "phot_g_mean_mag", "bp_rp"]
WORKERS: int = 8
ATTEMPTS: int = 4


def remote_files() -> list[str]:
    """Paths of every data file, relative to BASE, from the archive's own manifest"""
    with urllib.request.urlopen(f"{BASE}/_data_file_sizes.txt", timeout=60) as response:
        lines: list[str] = response.read().decode().splitlines()
    return [line.split("\t")[0].removeprefix("./") for line in lines if line.strip()]


def fetch(path: str, out_dir: Path) -> tuple[int, int]:
    """One file's columns -> out_dir/path. Returns (rows, bytes written); (0, 0) if already there."""
    target: Path = out_dir / path
    if target.exists():
        return 0, 0
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path = target.with_suffix(".tmp")
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with fsspec.filesystem("https").open(f"{BASE}/{path}") as remote:
                # pre_buffer merges the column chunks into a few large range requests
                table = pq.ParquetFile(remote, pre_buffer=True).read(columns=COLUMNS)
            pq.write_table(table, tmp, compression="zstd")
            _ = tmp.replace(target)
            return table.num_rows, target.stat().st_size
        except Exception as error:  # network hiccups are expected over thousands of files
            if attempt == ATTEMPTS:
                raise
            print(f"retry {attempt} for {path}: {error}", flush=True)
            time.sleep(5 * attempt)
    raise AssertionError("unreachable")


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    out_dir: Path = Path(sys.argv[1]).expanduser()
    paths: list[str] = remote_files()
    print(f"{len(paths)} files -> {out_dir}", flush=True)

    started: float = time.time()
    done = rows = size = failed = 0
    with ThreadPoolExecutor(WORKERS) as pool:
        jobs = {pool.submit(fetch, path, out_dir): path for path in paths}
        for job in as_completed(jobs):
            done += 1
            try:
                file_rows, file_size = job.result()
                rows += file_rows
                size += file_size
            except Exception as error:
                failed += 1
                print(f"FAILED {jobs[job]}: {error}", flush=True)
            if done % 25 == 0 or done == len(paths):
                minutes: float = (time.time() - started) / 60
                print(f"{done}/{len(paths)} files, {rows:,} rows, {size / 1e9:.1f} GB, {minutes:.0f} min", flush=True)
    print(f"finished with {failed} failed; rerun to retry them" if failed else "finished", flush=True)


if __name__ == "__main__":
    main()
