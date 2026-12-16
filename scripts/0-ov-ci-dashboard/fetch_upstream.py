#!/usr/bin/env python3
"""Fetch the OpenVINO CI runs of ggml-org/llama.cpp into docs/0-ov-ci-dashboard/data/upstream.json.

Usage:
  GH_TOKEN=<token> fetch_upstream.py

The run is incremental: it lists the runs created since 3 days before the newest stored run
(the last KEEP_DAYS days when the file is empty) and merges them by run id. Per-job results
(conclusion, queue and run time, runner) are fetched only for master runs, one API request
per run. When the API rate limit is almost
used up, the remaining runs keep no "jobs" key and the next run fetches them.

Without a token the GitHub API allows only 60 requests per hour.
"""
import concurrent.futures
import datetime
import http.client
import json
import logging
import os
import pathlib
import time
import urllib.error
import urllib.request

REPO = "ggml-org/llama.cpp"
WORKFLOWS = ("build-openvino.yml", "ci-self-hosted-openvino.yml")
API = f"https://api.github.com/repos/{REPO}"
DATA_FILE = pathlib.Path(__file__).resolve().parent.parent.parent / "docs" / "0-ov-ci-dashboard" / "data" / "upstream.json"
KEEP_DAYS = 90
OVERLAP_DAYS = 3     # re-list this many days: late completions and re-runs change old records
RATE_RESERVE = 50    # stop fetching jobs when fewer API requests than this remain
JOB_WORKERS = 4

TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
rate_remaining = None


class RateLimited(Exception):
    pass


def api_get(path):
    """GET one API path, return the parsed JSON. Retries server and connection errors."""
    global rate_remaining
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ov-ci-dashboard"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + path, headers=headers), timeout=60) as res:
                remaining = res.headers.get("X-RateLimit-Remaining")
                if remaining is not None:
                    rate_remaining = int(remaining)
                return json.load(res)
        except urllib.error.HTTPError as e:
            if e.code in (403, 429) and (e.headers.get("X-RateLimit-Remaining") == "0" or e.headers.get("Retry-After")):
                rate_remaining = 0
                raise RateLimited(path) from e
            if e.code < 500 or attempt == 3:
                raise
        except (OSError, http.client.HTTPException):
            # connection refused, reset, closed without a response, or timed out
            if attempt == 3:
                raise
        time.sleep(2 ** attempt)


def parse_time(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def list_runs(workflow, since):
    """All runs of one workflow created at or after `since`, newest first."""
    runs = []
    page = 1
    while True:
        batch = api_get(f"/actions/workflows/{workflow}/runs?per_page=100&page={page}")["workflow_runs"]
        runs += [r for r in batch if parse_time(r["created_at"]) >= since]
        if len(batch) < 100 or parse_time(batch[-1]["created_at"]) < since:
            return runs
        page += 1


def to_record(workflow, run):
    master = run["event"] != "pull_request" and run["head_branch"] == "master"
    rec = {
        "id": run["id"],
        "wf": workflow,
        "master": master,
        "event": run["event"],
        "status": run["status"],
        "conclusion": run["conclusion"],
        "created_at": run["created_at"],
        "attempt": run["run_attempt"],
    }
    # Commit and title are shown only for master runs.
    if master:
        rec["sha"] = run["head_sha"]
        rec["title"] = run["display_title"]
    return rec


def seconds_between(start, end):
    """Whole seconds from start to end; None when a time is missing or the job never ran."""
    if not start or not end:
        return None
    secs = int((parse_time(end) - parse_time(start)).total_seconds())
    return secs if secs >= 0 else None


def to_job(job):
    # GitHub-hosted runners get a new name for every job: keep one fixed name for them.
    hosted = job.get("runner_group_name") == "GitHub Actions"
    return {
        "id": job["id"],
        "name": job["name"],
        "conclusion": job["conclusion"],
        "wait": seconds_between(job.get("created_at"), job.get("started_at")),   # time in the queue
        "secs": seconds_between(job.get("started_at"), job.get("completed_at")),  # time on the runner
        "runner": "GitHub-hosted" if hosted else job.get("runner_name"),
        "labels": job.get("labels") or [],
    }


def fetch_jobs(rec):
    jobs = api_get(f"/actions/runs/{rec['id']}/jobs?per_page=100")["jobs"]
    # Sort by name: the Jobs API order is not stable between runs.
    return sorted((to_job(j) for j in jobs), key=lambda j: j["name"])


def write_data(data):
    """Write LF-only JSON, one run per line, so a daily update gives a small diff."""
    head = {k: v for k, v in data.items() if k != "runs"}
    lines = json.dumps(head, indent=2, ensure_ascii=False)[:-2] + ',\n  "runs": [\n'
    lines += ",\n".join("    " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in data["runs"])
    lines += "\n  ]\n}\n"
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    DATA_FILE.write_bytes(lines.encode("utf-8"))


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if not TOKEN:
        logging.warning("No GH_TOKEN or GITHUB_TOKEN: the API allows only 60 requests per hour")

    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = now - datetime.timedelta(days=KEEP_DAYS)
    old = {r["id"]: r for r in json.loads(DATA_FILE.read_text())["runs"]} if DATA_FILE.exists() else {}
    since = cutoff
    if old:
        newest = max(parse_time(r["created_at"]) for r in old.values())
        since = max(cutoff, newest - datetime.timedelta(days=OVERLAP_DAYS))

    runs = dict(old)
    for workflow in WORKFLOWS:
        listed = list_runs(workflow, since)
        logging.info("%s: %d runs since %s", workflow, len(listed), since.date())
        for run in listed:
            rec = to_record(workflow, run)
            prev = old.get(rec["id"])
            if prev and "jobs" in prev and prev["attempt"] == rec["attempt"] and prev["status"] == "completed":
                rec["jobs"] = prev["jobs"]
            runs[rec["id"]] = rec

    # Drop records past retention, and unfinished runs too old to be listed again.
    kept = [r for r in runs.values() if parse_time(r["created_at"]) >= cutoff
            and (r["status"] == "completed" or parse_time(r["created_at"]) >= since)]
    kept.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)

    todo = [r for r in kept if r["master"] and r["status"] == "completed" and "jobs" not in r]

    def work(rec):
        if rate_remaining is not None and rate_remaining < RATE_RESERVE:
            return
        try:
            rec["jobs"] = fetch_jobs(rec)
        except RateLimited:
            pass

    with concurrent.futures.ThreadPoolExecutor(JOB_WORKERS) as pool:
        list(pool.map(work, todo))
    missing = sum(1 for r in todo if "jobs" not in r)
    logging.info("Fetched jobs for %d master runs, %d left for the next run (API requests remaining: %s)",
                 len(todo) - missing, missing, rate_remaining)

    write_data({"generated_at": now.isoformat(timespec="seconds"), "repo": REPO, "workflows": list(WORKFLOWS), "runs": kept})
    logging.info("Wrote %d runs (%d master) to %s", len(kept), sum(1 for r in kept if r["master"]), DATA_FILE)


if __name__ == "__main__":
    main()
