# Gravity Studio — Remaining Limitations & External Dependencies

**Date:** 2026-12-20

This document records real, honest limitations observed during Phase 1 + Phase 2 testing — nothing hidden or overstated.

---

## 1. External Provider & Hardware Limitations

1. **Free-Tier Cloud Rate Limits (`429` / `Free usage limit reached`):**
   - Free OpenCode gateway models can temporarily hit `Free usage limit reached` during back-to-back stress tests (observed during the first `B2-ARTIFACTS`–`B2-F2` attempt; recovered on verified Free Google models `gemini-3-flash-preview` / `gemini-3.5-flash-lite`).
   - Free Google AI Studio keys return 503/busy on `gemini-4-hydrogen`/`3.8-flash`/`3.6-flash` and 0 free quota on flagship `gemini-4-neon`/`4-carbon`/`3.1-pro-preview` (Paid key intentionally untouched).
2. **Local 30B Ollama + Heavy MCP Tool Schema Overhead:**
   - Direct local `ollama/qwen3-coder:30b` inference works cleanly (**`23.5s`**, **`15.77 tok/s`**, strict offline `leakedCloud=false`), and lightweight prior OpenCode coding runs completed in `464.9s`.
   - However, when **all 6 MCP servers (133 tool schemas)** are enabled simultaneously in an 8K-context CPU-offloaded OpenCode session on this PC (`GTX 1650`, 4 GB VRAM), prompt prefill exceeds 600s. Users running offline 30B models should disable unnecessary remote MCP servers for speed.
   - Note: Ollama desktop service is stopped when not in use; Gravity Studio's **Start / Reconnect** button now auto-resolves `OLLAMA_MODELS=M:\OllamaModels` and starts it automatically.

## 2. Built-In Feature Caveats

1. **Local OCR Spacing on Tight All-Caps Fonts (`F3`):**
   - RapidOCR (`rapidocr-onnxruntime` PP-OCRv4, 100% offline) achieved **98.5% average confidence** and valid searchable PDF export, but collapsed spaces on tightly kerned ALL-CAPS Arial text (`COTTONPOPLIN`). Users should review OCR output on dense/all-caps scans (low-confidence warning banners also alert automatically on blurry/low-contrast scans).
2. **First-Time Setup on Fresh Machines (`.gravity-runtime/doc-venv/`):**
   - On this machine, `.gravity-runtime/doc-venv/` is already installed and ready (8 packages). Because it is gitignored to keep the repository small, a fresh clone clicks **Set Up Local OCR Engine** once inside `FilesPanel` / File tab (runs `uv` privately without polluting global Python).
3. **Python `.exe` Packaging (`PyInstaller`):**
   - Native Windows `.exe` compilation via `.NET` `csc.exe` works out of the box (`F2`). Python `PyInstaller` packaging uses a project's own `.venv` when installed (e.g., VOX).
4. **Non-Image Binary Renderers:**
   - `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg` preview inline; PDF/images expose the inline **Local OCR** bar (`Extract Text`, `Run OCR`, `Searchable PDF`). Non-image binaries (`.pdf`, `.docx`, `.xlsx`, `.zip`, `.exe`) open in the default Windows app rather than an embedded Office/PDF canvas.

## 3. Optional Unconfigured / Untested Items

1. **Optional MCPs:** `filesystem` and `postgres` MCPs remain `not_configured` (built-in OpenCode filesystem tools already handle local files; `postgres` requires a user-supplied `POSTGRES_URL`).
2. **Paid Google Models:** `NOT VERIFIED` in this cycle to strictly respect zero Paid API spend.
3. **Vite Bundle Warning:** `dist/assets/index-*.js` is ~511.8 kB minified (~128.2 kB gzipped); builds cleanly in ~3.3s. Code-splitting is a minor future polish opportunity.
4. **Quick-Mode Skipped Tests:** `node scripts/run_regression_suite.mjs --quick` skips 2 long-running live-only suites (`26 PASS, 0 FAIL, 2 skipped`); those live workflows are covered directly in `data/master-acceptance-results.json` (`30/30 PASS`).
