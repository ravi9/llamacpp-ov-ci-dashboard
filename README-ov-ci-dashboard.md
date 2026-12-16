# llama.cpp OpenVINO Backend CI Dashboard

Tracks the CI health of the [OpenVINO backend](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENVINO.md) in [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp), on `master` and on pull requests.

### Explore the Dashboard: <https://ravi9.github.io/llamacpp-ov-ci-dashboard/>

**Tracked:** `CI (openvino)` · `CI (self-hosted OpenVINO backend)` — pass/fail/cancelled status per master commit and per day, run and queue times, 90-day history.

---

## How it works

The dashboard shows the results of the `build-openvino.yml` and `ci-self-hosted-openvino.yml` runs that `ggml-org/llama.cpp` does itself. This repo runs no CI of its own.

Every day at 5:00 AM PST (13:00 UTC), `.github/workflows/0-ov-ci-dash-fetch-upstream.yml` reads the runs from the GitHub API with `scripts/0-ov-ci-dashboard/fetch_upstream.py`, updates `docs/0-ov-ci-dashboard/data/upstream.json` and redeploys the page. The built-in `GITHUB_TOKEN` is enough; no personal access token is needed.

To update the dashboard right away: Actions -> "[OV CI Dashboard] Fetch upstream OV CI status" -> **Run workflow** on `master`, or:

```bash
gh workflow run 0-ov-ci-dash-fetch-upstream.yml --repo ravi9/llamacpp-ov-ci-dashboard
```

---

## Links

- [LlamaCPP OpenVINO CI Dashboard](https://ravi9.github.io/llamacpp-ov-ci-dashboard/)
- [OpenVINO Docs](https://docs.openvino.ai/)
- [LlamaCPP OpenVINO Backend Docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENVINO.md)
- [LlamaCPP Download Metrics Dashboard](https://github.com/ravi9/llamacpp-metrics)
