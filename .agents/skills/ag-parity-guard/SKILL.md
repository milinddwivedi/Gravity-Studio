---
name: ag-parity-guard
description: Enforces Antigravity parity scope checking, real Verification Gate execution, and evidence logging in Gravity Studio.
---

# Antigravity Parity Guard

Before editing any file in `gravity-studio`:
1. Read `docs/parity/FEATURE_PARITY_MATRIX.md` and `data/parity-matrix.json`.
2. Identify the exact `AG-*` Feature ID you are upgrading (e.g., `AG-CONV-01`, `AG-ORCH-01`, `AG-BROW-01`).
3. Verify the target files first (`read_file`) and never break existing working controls.
4. After editing, run `npm run verify` and `node scripts/run_regression_suite.mjs`.
5. Update `data/parity-matrix.json` and `docs/parity/FEATURE_PARITY_MATRIX.md` with exact observed test IDs and command outputs.
