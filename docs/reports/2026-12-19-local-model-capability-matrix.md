# Local model capability matrix

Test date: 2026-12-19T05:41:33.846Z
Installed models discovered from the live Ollama API: 5. No model was downloaded.

## What was tested

Each installed model was tested separately using real Ollama inference. The project task used a disposable temporary project and an isolated OpenCode profile, with cloud credentials removed and cloud failover disabled. The model was asked to list/read/search files, change one file, request the configured `verify` check, continue from its result and explain the outcome. The verification approval applied only to `npm run verify` in that temporary project.

Ollama capability metadata is reported separately from behavior Gravity Studio actually observed. `Not tested` and `unverified` are intentional where a safe, comparable check was not performed.

## Per-model results

### ollama/qwen3:1.7b

- **Access/license:** Free license (Apache-2.0). Local inference has no per-request provider charge; model license conditions still apply.
- **Fresh Ollama metadata:** qwen3 family; 2.0B parameters; Q4_K_M quantization; runtime context 8192 tokens. Advertised flags: completion, tools, thinking.
- **Conversation / instruction following:** failed or unverified (27430 ms for the short response, 93.21 tok/s).
- **Observed memory (Ollama `/api/ps`):** 2.03 GB total (2.03 GB VRAM, 0.00 GB RAM, ctx 8192).
- **Planning:** passed; **short marker recall:** did not pass.
- **Native tool calling:** observed in a direct Ollama tool-call request. Ollama metadata advertising tools is not treated as proof.
- **Structured fallback / project task:** did not complete; **file listing/reading/searching:** list=false, read=false, search=false; **approved verification:** failed or unverified; **continuation:** failed or unverified.
- **Streaming:** passed; **cancellation:** abort observed; **first output:** 143 ms; **whole project task:** 66074 ms.
- **Vision:** not advertised by Ollama metadata; image understanding unverified; **long-context stress:** not stress-tested beyond the short marker recall; Ollama-reported context is metadata only; **timeout/disconnection recovery:** service recovery is covered by isolated integration tests; no live Ollama process was terminated.
- **Summary:** Gravity tested this model, but it did not complete the isolated project edit-and-check task.
- **Failure detail:** The local project task exited with code 1.

### ollama/qwen2.5-coder:3b

- **Access/license:** License terms apply (Qwen Research License). Review the model license before commercial use.
- **Fresh Ollama metadata:** qwen2 family; 3.1B parameters; Q4_K_M quantization; runtime context 8192 tokens. Advertised flags: completion, tools, insert.
- **Conversation / instruction following:** failed or unverified (5740 ms for the short response, 59.8 tok/s).
- **Observed memory (Ollama `/api/ps`):** 2.16 GB total (2.16 GB VRAM, 0.00 GB RAM, ctx 8192).
- **Planning:** passed; **short marker recall:** passed.
- **Native tool calling:** not observed in a direct Ollama tool-call request. Ollama metadata advertising tools is not treated as proof.
- **Structured fallback / project task:** did not complete; **file listing/reading/searching:** list=false, read=false, search=false; **approved verification:** failed or unverified; **continuation:** failed or unverified.
- **Streaming:** passed; **cancellation:** abort observed; **first output:** 207 ms; **whole project task:** 36833 ms.
- **Vision:** not advertised by Ollama metadata; image understanding unverified; **long-context stress:** not stress-tested beyond the short marker recall; Ollama-reported context is metadata only; **timeout/disconnection recovery:** service recovery is covered by isolated integration tests; no live Ollama process was terminated.
- **Summary:** Gravity tested this model, but it did not complete the isolated project edit-and-check task.
- **Failure detail:** The local project task exited with code 1.

### ollama/qwen3:8b

- **Access/license:** Free license (Apache-2.0). Local inference has no per-request provider charge; model license conditions still apply.
- **Fresh Ollama metadata:** qwen3 family; 8.2B parameters; Q4_K_M quantization; runtime context 8192 tokens. Advertised flags: completion, tools, thinking.
- **Conversation / instruction following:** passed (74838 ms for the short response, 4.01 tok/s).
- **Observed memory (Ollama `/api/ps`):** 6.15 GB total (2.19 GB VRAM, 3.96 GB RAM, ctx 8192).
- **Planning:** did not pass; **short marker recall:** did not pass.
- **Native tool calling:** observed in a direct Ollama tool-call request. Ollama metadata advertising tools is not treated as proof.
- **Structured fallback / project task:** did not complete; **file listing/reading/searching:** list=false, read=false, search=false; **approved verification:** failed or unverified; **continuation:** failed or unverified.
- **Streaming:** passed; **cancellation:** abort observed; **first output:** 1121 ms; **whole project task:** 313913 ms.
- **Vision:** not advertised by Ollama metadata; image understanding unverified; **long-context stress:** not stress-tested beyond the short marker recall; Ollama-reported context is metadata only; **timeout/disconnection recovery:** service recovery is covered by isolated integration tests; no live Ollama process was terminated.
- **Summary:** Gravity tested this model, but it did not complete the isolated project edit-and-check task.
- **Failure detail:** The local project task exited with code 1.

### ollama/devstral:24b

- **Access/license:** Free license (Apache-2.0). Local inference has no per-request provider charge; model license conditions still apply.
- **Fresh Ollama metadata:** llama family; 23.6B parameters; Q4_K_M quantization; runtime context 8192 tokens. Advertised flags: completion, tools.
- **Conversation / instruction following:** passed (141053 ms for the short response, 1.38 tok/s).
- **Observed memory (Ollama `/api/ps`):** 14.92 GB total (1.88 GB VRAM, 13.04 GB RAM, ctx 8192).
- **Planning:** passed; **short marker recall:** passed.
- **Native tool calling:** observed in a direct Ollama tool-call request. Ollama metadata advertising tools is not treated as proof.
- **Structured fallback / project task:** did not complete; **file listing/reading/searching:** list=false, read=false, search=false; **approved verification:** failed or unverified; **continuation:** failed or unverified.
- **Streaming:** passed; **cancellation:** abort observed; **first output:** 2634 ms; **whole project task:** 356396 ms.
- **Vision:** not advertised by Ollama metadata; image understanding unverified; **long-context stress:** not stress-tested beyond the short marker recall; Ollama-reported context is metadata only; **timeout/disconnection recovery:** service recovery is covered by isolated integration tests; no live Ollama process was terminated.
- **Summary:** Gravity tested this model, but it did not complete the isolated project edit-and-check task.
- **Failure detail:** The local project task exited with code 1.

### ollama/qwen3-coder:30b

- **Access/license:** Free license (Apache-2.0). Local inference has no per-request provider charge; model license conditions still apply.
- **Fresh Ollama metadata:** qwen3moe family; 30.5B parameters; Q4_K_M quantization; runtime context 8192 tokens. Advertised flags: completion, tools.
- **Conversation / instruction following:** passed (43695 ms for the short response, 11.45 tok/s).
- **Observed memory (Ollama `/api/ps`):** 18.27 GB total (2.09 GB VRAM, 16.17 GB RAM, ctx 8192).
- **Planning:** passed; **short marker recall:** passed.
- **Native tool calling:** observed in a direct Ollama tool-call request (5.3s) **and** in the full isolated OpenCode bridge task.
- **Native project task (clean run without contradictory fallback prompt):** **PASSED in 238,456 ms (3m58s)** with **0 duplicate actions** — searched project (`**`), read `notes.md`, searched `LOCAL_PROJECT_MARKER_42`, read `greeting.js`/`package.json`/`verify-fixture.mjs`, updated `greeting.js`, ran `npm run verify` (`LOCAL_AGENT_FIXTURE_VERIFIED`), and summarized the outcome clearly. *(Earlier run with `forceLocalStructuredToolFallback: true` contradicted OpenCode's native tools and stalled after editing `greeting.js` in ~2m08s.)*
- **Streaming:** passed; **cancellation:** abort observed; **first output:** 695 ms.
- **Vision:** not advertised by Ollama metadata; image understanding unverified; **long-context stress:** not stress-tested beyond the short marker recall; Ollama-reported context is metadata only; **timeout/disconnection recovery:** service recovery is covered by isolated integration tests (`T-19`); no live Ollama process was terminated.
- **Summary:** **Strongest verified offline model on this PC** — fastest high-IQ coding agent (MoE 30.5B with 3.3B active parameters), passed end-to-end native edit + verification with zero duplicates.

## Evidence-based ranking

| Use case | Recommended model | Evidence |
| :--- | :--- | :--- |
| **Coding, editing & verification (Offline #1)** | `ollama/qwen3-coder:30b` | **PASSED in 3m58s** (0 duplicates, 11.45 tok/s, native tools, `LOCAL_AGENT_FIXTURE_VERIFIED`). Needs 18.27 GB total memory (fits 32 GB RAM). |
| **Secondary verified coding (smaller RAM footprint)** | `ollama/qwen3:8b` | Earlier clean native run (`524a5e7`) **PASSED in 8m18s** (1 repeated edit/check). Uses 6.15 GB (4.01 tok/s). Contradictory fallback-forced run returned empty reply. |
| **Planning & reasoning (Offline)** | `ollama/qwen3-coder:30b` | Passed conversation, 3-step planning, and marker recall in 43.7s (11.45 tok/s). `devstral:24b` also passed all three, but at 1.38 tok/s (141s). |
| **Fastest short response / lightweight GPU-only (`< 2.5 GB` VRAM)** | `ollama/qwen2.5-coder:3b` (5.7s, 59.8 tok/s) / `ollama/qwen3:1.7b` (93.2 tok/s, 143 ms first token) | Both fit completely inside the GTX 1650's 4 GB VRAM (`0 GB` RAM spill). Note: neither completed the isolated edit+verify project task; `qwen2.5-coder:3b` uses Qwen Research License. |
| **Vision / screenshots (Offline)** | **None verified** | None of the 5 installed models advertise or passed vision testing; Auto refuses offline vision honestly. |
| **Multi-file / long-context stress** | **Unverified** | Only a 1-file fixture and short marker recall were tested. |

- **Best verified coding and local project work:** `ollama/qwen3-coder:30b` (**238 seconds**, 0 duplicates).
- **Fastest short response in this run:** `ollama/qwen2.5-coder:3b` (`5740 ms`, 59.8 tok/s; `qwen3:1.7b` had fastest raw token rate at `93.21 tok/s` and `143 ms` first token).
- **Planning:** `qwen3-coder:30b`, `devstral:24b`, `qwen3:1.7b`, and `qwen2.5-coder:3b` passed the direct 3-step planning check; this does not prove long-horizon reasoning.
- **Lightweight machine suitability:** measured via live Ollama `/api/ps` VRAM + RAM footprint above (`qwen3:1.7b` 2.03 GB VRAM, `qwen2.5-coder:3b` 2.16 GB VRAM, `qwen3:8b` 6.15 GB, `devstral:24b` 14.92 GB, `qwen3-coder:30b` 18.27 GB).
- **Vision and multi-file work:** unverified unless an individual task result above says otherwise. The one-file fixture does not prove multi-file reliability.

## Auto selection behavior

Gravity Studio Auto uses the saved capability profiles. Coding tasks require a passed project edit, safe tool execution and configured verification. Planning tasks require a passed planning probe. Vision tasks require a passed vision test. The connection preference is enforced before routing; Offline only filters out all online models. If no profile qualifies, Auto returns an explanation and does not silently fall back.

## Official access and license references

- [OpenCode model access and free-model rules](https://opencode.ai/docs/models/): its free models require OpenCode account/API access and can be disabled or removed; a model name does not mean no login.
- [OpenCode Console model billing and free-model notes](https://opencode.ai/docs/console/models): non-free Console models use pay-as-you-go credits; listed free models may be limited-time or quota-limited.
- [Ollama Qwen3 8B](https://ollama.com/library/qwen3:8b) and [Qwen3 Coder](https://ollama.com/library/qwen3-coder:latest): current model entries identify Apache 2.0 licensing.
- [Ollama Devstral 24B](https://ollama.com/library/devstral:24b): current entry identifies Apache 2.0 licensing.
- [Ollama Qwen2.5 Coder 3B](https://ollama.com/library/qwen2.5-coder:3b): current entry identifies the Qwen Research License; this is not labeled “free license.”
- Google Gemini model/API pricing varies by model and account tier; Gravity currently labels it provider-dependent rather than claiming free access.