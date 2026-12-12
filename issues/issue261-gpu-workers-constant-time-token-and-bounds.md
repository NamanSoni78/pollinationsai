# Issue 261: Non-constant-time / fail-open `x-backend-token` auth across 4 GPU workers and unbounded inference/reference inputs in `flux` & `klein`

- **Severity:** High (timing side-channel / fail-open auth on shared `PLN_GPU_TOKEN` + GPU slot monopolization / pre-decode OOM)
- **Base:** `upstream/main` (`437840881`)
- **Fix Branch:** `solution261-gpu-workers-constant-time-token-and-bounds` (`7eec7773a`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/296

## Root Cause
1. `operations/infrastructure/gpu/dreamshaper/server.py`, `flux/server.py`, `klein/handler.py`, and `zimage/server.py` compared `x_backend_token != BACKEND_TOKEN` directly instead of using `hmac.compare_digest` with an explicit falsy check (unlike `moss/server.py`), creating a timing side-channel against the shared `PLN_GPU_TOKEN` and failing open (`None != None` -> `False`) if `BACKEND_TOKEN` is unset.
2. `flux/server.py` accepted unbounded `steps: int` and empty `prompts: []` (`IndexError` 500); `klein/handler.py` accepted unbounded `num_inference_steps`, `guidance_scale`, `images` list length, malformed `data:` URIs without a comma (`IndexError` 500), and decoded reference images directly via `.convert("RGB")` without base64 byte or lazy pixel-area caps.

## Safe Offline Reproduction
Import the four worker modules with lightweight CPU stubs:
- **Before fix (RED):** `dreamshaper.verify_backend_token(None)` returned `True` when `BACKEND_TOKEN` was `None`; `flux.ImageRequest(prompts=[], steps=99999)` and `klein.ImageRequest(num_inference_steps=99999, guidance_scale=9999.0, images=["a"]*50)` validated without error.
- **After fix (GREEN):** All four workers reject missing/wrong/unset tokens with HTTP `403` using `hmac.compare_digest`; out-of-range inference parameters fail Pydantic validation; oversized base64 strings, malformed `data:` URIs, and >4096x4096 reference images return HTTP `400` before RGB decompression.

## Fix
- Hardened `verify_backend_token()` with `hmac.compare_digest` and fail-closed checks across all four GPU workers.
- Added Pydantic bounds in `flux/server.py` (`steps: 1..8`, `prompts: min_length=1`) and `klein/handler.py` (`num_inference_steps: 1..8`, `guidance_scale: 0..20`, `images: max_length=10`, plus `MAX_REF_IMAGE_B64_LEN` and `MAX_REF_IMAGE_PIXELS` pre-decode checks).
- Added offline regression suite `operations/infrastructure/gpu/test_worker_hardening.py` (`python3 -m unittest -v operations/infrastructure/gpu/test_worker_hardening.py` — 3/3 passed).
