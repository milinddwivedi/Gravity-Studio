# Local Inference Architecture Comparison

Date: 2026-12-19

## Plain-English Recommendation

**Short term (now):** Choose **Option B — Internally Managed Ollama** behind a clean runtime adapter. It gives you the single-app experience immediately (Gravity Studio starts Ollama invisibly, downloads models, monitors health, and shuts down cleanly) **without forcing you to re-download your 41+ GB of models already stored in `M:\OllamaModels`**.

**Next milestone (clean PCs / zero-prereq installer):** Add **Option D — Bundled `llama-server`** as an optional second adapter behind the exact same interface so someone installing Gravity Studio on a brand-new Windows PC doesn't even need to install Ollama separately.

---

## Side-by-Side Comparison

| Criterion | Option A: External Ollama (Current) | Option B: Gravity-Managed Ollama *(Recommended Now)* | Option C: External Alt Runtime (LM Studio / Jan) | Option D: Bundled `llama.cpp` / `llama-server` *(Phase B)* |
| :--- | :--- | :--- | :--- | :--- |
| **One-App UX** | Poor — user must start/manage Ollama separately | **Good** — invisible auto-start & lifecycle inside Gravity Studio (if installed) | Poor — another heavy desktop app to install & run | **Best** — true single installer, zero external apps |
| **Uses Existing `M:\OllamaModels`** | Yes | **Yes (0 re-download)** | No (different format/folders) | Needs raw `.gguf` download or manifest reader |
| **Speed (GTX 1650 4 GB + 32 GB RAM)** | Good (`llamacpp` runner, CUDA) | **Good** (identical runner) | Good | **Slightly better** (fewer HTTP hops, direct flags) |
| **Windows Reliability** | Medium (breaks if tray app closed) | **High** (auto-restarts on demand, honours `OLLAMA_HOST`) | Medium (depends on user opening app) | **High** (version-pinned binary shipped with app) |
| **GPU/CPU Offload** | Automatic CUDA + RAM offload | Automatic CUDA + RAM offload | Automatic | Direct `-ngl` / `-c` control; CUDA build increases installer size ~150–350 MB |
| **Installation Complexity** | 2 installers (Gravity + Ollama) | 2 initially (1 click if already installed) | 2 installers | **1 installer** (larger download size) |
| **Maintenance Burden** | Low | **Low** (reuses existing tested Ollama code) | High (third-party UI/API changes) | Medium (we must track `llama.cpp` releases & CUDA DLLs) |
| **100% Offline After Setup** | Yes | **Yes** | Yes | **Yes** |
| **Tool Calling with OpenCode** | Native via `/v1` | **Native via `/v1`** | Requires manual server setup | Native via `llama-server` OpenAI `/v1` + `--jinja` |

## Why We Rejected Option C & Immediate Full Rewrite to Option D

- **Option C** trades one separate app (Ollama) for a heavier separate app (LM Studio) — opposite of your single-app goal.
- **Immediate rewrite to Option D** would discard a working runtime, invalidate `M:\OllamaModels` (~41.4 GB already downloaded), and delay fixing real bugs happening today. Putting a provider-independent interface in place first lets us migrate later with zero chat/orchestrator churn.
