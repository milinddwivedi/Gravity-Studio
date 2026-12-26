---
name: video-studio
description: Autonomous AI-directed local multi-engine Video Production Studio (18 skills, 11 specialist agents, 28 studio_engine subcommands, deep intake/analyze, real photo/icon/music/SFX acquisition, custom Remotion/HyperFrames/Blender/Manim, zero meta-labels, profile-aware QA).
---

# Gravity Studio — Video Production Studio Skill

Create, animate, edit, grade, mix, package, and QA-verify **real local videos** via the upgraded **Video Production Studio (VPS)** at `M:\VIDEO PRODUCTION STUDIO` and Gravity Studio's local `gravity-tools` MCP bridge.

## Studio Architecture (Brand-Agnostic)
- **18 VPS Skills** (`M:\VIDEO PRODUCTION STUDIO\.agents\skills\`): `creative-director`, `storytelling-direction`, `cinematography`, `anti-ai-editorial-craft`, `motion-design`, `brand-kit-direction`, `captions-localization`, `3d-visual-effects`, `blender-3d-studio`, `manim-explainer`, `remotion-motion-studio`, `vfx-compositing-matting`, `video-editing`, `smart-footage-editor`, `sound-engineering`, `color-science-grading`, `video-qa`, `delivery-encoding-qa`.
- **11 VPS Specialist Agents** (`M:\VIDEO PRODUCTION STUDIO\.agents\agents\*.md`, plus built-in `video-director` fallback): `research-fact-checker`, `creative-director`, `storyboard-shot-planner`, `cinematographer-lighting`, `3d-blender-artist`, `motion-designer`, `vfx-compositor`, `video-editor`, `sound-engineer`, `colorist-packager`, `video-qa-critic` (independent verifier — inspects renders and reports PASS/WARN/FAIL without editing outputs).
- **Brand Kits** (`M:\VIDEO PRODUCTION STUDIO\brands\<id>\brand.json`, schema `schemas/brand_kit.schema.json`): brand-agnostic visual/audio token kits (`default-editorial`, `tech-keynote`, `_template`). Never hardcode personal channel or third-party brand identities.
- **Export & QA Profiles** (`resources/presets/qa-profiles.json` & `resources/presets/export-profiles.json`): `youtube-sdr`, `social-9x16`, `broadcast-sdr`, `mezzanine-prores`, `alpha-overlay`, `hdr10-pq`, `silent-plate`. Always pass `--profile <name>` so pixel format (`yuv422p10le`, alpha, BT.2020 PQ), loudness target, and silence rules match the delivery target.
- **Unified Safe Zones**: `9:16` = Top 140px / Bottom 280px / Right 110px (at 1080×1920); `16:9` = 10% title-safe margin.

## 27 `gravity-tools` MCP Tools (11 Doc + 16 Video)
Prefer `gravity-tools` MCP video tools for structured, workspace-validated execution:
1. `video_studio_status` — probe local engines, models, brand kits, QA profiles, and compositions.
2. `video_list_assets` — list cataloged CC0 music beds, SFX, LUTs, textures, 3D rigs, shaders, and templates.
3. `video_probe` — inspect container, codecs, resolution, FPS, color metadata, audio, and contact sheet.
4. `video_create` — generate procedural/multi-style clips via `electron/videoWorker.py` (`cinematic`, `realistic`, `cartoon`, `paper-plane`, `3d`, `2d`).
5. `video_edit` — nonlinear edits (`polish`, `trim`, `concat`, `reframe`, `speed`, `overlay`, `grade`, `captions`, `audio`, `export-gif`, or `ops[]`).
6. `video_qa` — run profile-aware full-duration QA (`--profile`) with adaptive contact sheet and gate breakdown.
7. `video_brief` — infer engine, aspect, LUT, music, profile, and beat plan from a short prompt.
8. `video_scenes` — shot-boundary detection via PySceneDetect.
9. `video_auto_cut` — automatic dead-air silence removal with optional one-pass polish.
10. `video_polish` — one-pass footage denoise/grade/sharpen/loudnorm (NVENC with automatic `libx264` CPU fallback).
11. `video_remotion` — render Remotion 4.0 + GSAP + Three.js compositions (prefer custom `--entry` TSX using `viralMotion.tsx` or `painterlyMotion.tsx`; NEVER auto-select `VerticalReelKinetic`).
12. `video_blender` — headless Blender 5.3.1 EEVEE Next / Cycles renders (AgX color management, optional `--export-glb`).
13. `video_manim` — Manim Community 0.22.1 vector/chart explainers (`BenchmarkManimScene`, zero-LaTeX `Text`, `.gravity-runtime/manim-venv`).
14. `video_render_html` — render deterministic HTML/CSS/SVG/GSAP scenes via HyperFrames 0.10.70 (Apache-2.0) / `render_html_scene.mjs`.
15. `video_tts_transcribe` — offline Kokoro-ONNX / Edge-TTS / SAPI5 voiceover synthesis + Faster-Whisper word-aligned SRT/VTT/ASS captions.
16. `video_mix_and_deliver` — multi-bus audio mastering (`scipy` + `pyloudnorm` + FFmpeg, look-ahead ducking, stems), platform packaging, SHA-256 `delivery_manifest.json`, and multi-track OpenTimelineIO (`.otio` / FCPXML / EDL).

## `studio_engine.py` CLI Reference (Windows PowerShell 5.1)
Use `;` (never `&&` or `||`) and run **one clean command per shell call**:
- Python venv: `$PY = "M:\Free and more usage -AG\gravity-studio\.gravity-runtime\doc-venv\Scripts\python.exe"`
- Manim/OTIO venv: `$MANIM_PY = "M:\Free and more usage -AG\gravity-studio\.gravity-runtime\manim-venv\Scripts\python.exe"`
- Subcommands on `scripts/studio_engine.py` (28): `intake` (`--deep-media --verify-news`), `analyze`, `project`, `acquire` (`icons|images|music|sfx`), `brief`, `probe`, `scenes`, `auto-cut`, `polish`, `edit`, `render`, `remotion` (`--entry`), `blender`, `manim`, `render-html`, `tts`, `transcribe`, `mix-audio`, `matte`, `grade`, `color-lut`, `qa`, `otio-export`, `export-platform`, `deliver`, `rebuild-catalog`, `validate`.
- Modular pipeline scripts: `scripts/context_intake.py`, `scripts/media_analyze.py`, `scripts/asset_acquire.py`, `scripts/qa_inspector.py` (`--profile` + RapidOCR `ai_meta_label_hygiene`), `scripts/audio_master.py`, `scripts/tts_align.py`, `scripts/matte_and_depth.py` (MIT `rembg` + Apache-2.0 Depth-Anything-V2; zero GPL Python imports), `scripts/color_lut.py`, `scripts/delivery_packager.py`, `scripts/render_html_scene.mjs`.

## Safety & Mandatory QA Gate
1. **Strict Workspace Boundary:** Never read, run scripts from, or write outputs outside authorized workspace roots (active project, linked VPS directory, or staged attachments/outputs). Never overwrite original user source footage.
2. **Spec-First Execution:** Write JSON specs/props inside the authorized output directory first, then execute one clean MCP call or CLI command.
3. **Mandatory Profile-Aware QA & Zero Meta-Labels:** Never render unnecessary AI/meta labels (`Founder Story`, `Scene 01`, `Process 01/03`, `Key Features`, `Chapter 1`, `The Hook`, `The Takeaway`, `WATCH THIS`). Every rendered or edited video MUST pass `scripts/qa_inspector.py --input <out.mp4> --profile <profile> --report <out-qa.json> --contact-sheet <out-cs.jpg>` (or `video_qa` MCP), including RapidOCR `ai_meta_label_hygiene`. Pass `--profile silent-plate` / `--allow-silent` only for intentionally silent 3D/Manim plates.
4. **Visual + Metric Verification:** Inspect the generated contact sheet visually for safe-zone clipping, black/frozen frames, or framing defects, and report only real verified probe/QA metrics (`gates`, resolution, FPS, duration, LUFS/dBTP, VMAF when reference provided). Fix and re-render if any gate fails.
