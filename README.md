# llama.cpp OpenVINO Backend CI Dashboard

Tracks the CI health of the [OpenVINO backend](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENVINO.md) in [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp), on `master` and on pull requests.

### Explore the Dashboard: <https://ravi9.github.io/llamacpp-ov-ci-dashboard/>

**Tracked:** `CI (openvino)` · `CI (self-hosted OpenVINO backend)` — pass/fail/cancelled status per master commit and per day, run and queue times, 90-day history.

---

## How it works

```mermaid
flowchart LR
    A["ggml-org/llama.cpp<br>OpenVINO CI runs<br>master + pull requests"]
    B["Daily workflow<br>5:00 AM PST<br>fetch_upstream.py"]
    C["data/upstream.json<br>90 days of runs"]
    D["GitHub Pages<br>dashboard"]
    A -->|GitHub API| B
    B -->|commit| C
    C -->|deploy| D
```

- This repo runs no CI of its own. It only reads the results of upstream runs.
- The built-in `GITHUB_TOKEN` is enough. No personal access token is needed.

| Part | File |
|---|---|
| Daily workflow | `.github/workflows/0-ov-ci-dash-fetch-upstream.yml` |
| Fetch script | `scripts/0-ov-ci-dashboard/fetch_upstream.py` |
| Data | `docs/0-ov-ci-dashboard/data/upstream.json` |
| Page | `docs/0-ov-ci-dashboard/` (`index.html`, `app.js`, `upstream.js`) |

To update the dashboard right away, run the workflow on `main` from the Actions tab, or:

```bash
gh workflow run 0-ov-ci-dash-fetch-upstream.yml --repo ravi9/llamacpp-ov-ci-dashboard
```

---

## Links

- [LlamaCPP OpenVINO CI Dashboard](https://ravi9.github.io/llamacpp-ov-ci-dashboard/)
- [OpenVINO Docs](https://docs.openvino.ai/)
- [LlamaCPP OpenVINO Backend Docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENVINO.md)
- [LlamaCPP Download Metrics Dashboard](https://github.com/ravi9/llamacpp-metrics)
