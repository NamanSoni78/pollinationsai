# Issue #258: Direct `fetch()` Image Model Handlers Missing Timeouts, `redirect: "manual"`, 502 Error Wrapping, and Bounded Error Body Reads

- **Severity:** High (Resource Exhaustion / Worker Hang / Credential-Bearing Redirect Risk / Unbounded Error-Body Read)
- **Affected Files:**
  - `gen.pollinations.ai/src/image/models/azureFluxKontextModel.ts` (`callAzureFluxKontext`, `callAzureFlux11Pro`, `callAzureFlux2`)
  - `gen.pollinations.ai/src/image/models/azureMaiImageModel.ts` (`callAzureMaiImage`)
  - `gen.pollinations.ai/src/image/models/inferencePortImageModel.ts` (`callInferencePortImage`)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution258-image-direct-fetch-timeouts-redirects-and-error-cap` (`434f93c54`)
- **Pull Request:** https://github.com/NamanSoni78/pollinationsai/pull/273

## Root Cause
While `gen.pollinations.ai/src/image/utils/fetchUpstream.ts` was hardened in earlier work, five direct `fetch()` calls in `azureFluxKontextModel.ts` (3), `azureMaiImageModel.ts` (1), and `inferencePortImageModel.ts` (1) bypassed `fetchUpstream`:
1. **No `AbortSignal.timeout(...)`**: A stalled or blackholed upstream endpoint could hold worker requests open indefinitely without timing out.
2. **Default redirect following (no `redirect: "manual"`)**: Requests carrying upstream credentials (`api-key` / `Authorization`) followed 3xx redirects automatically instead of pinning the target origin.
3. **No structured `UpstreamError(502)` wrapping on network/timeout errors**: Raw `fetch()` rejections propagated unhandled instead of returning a normalized 502 `UpstreamError`.
4. **Unbounded `await response.text()` on error responses in `inferencePortImageModel.ts`**: An oversized or streaming error body from InferencePort was buffered without any byte limit or stream cancellation.

## Safe Offline Verification (RED → GREEN)
Verification was conducted strictly offline in Node 18 (`$0` live API spend; no live `pollinations.ai` endpoints probed):
- **RED (before patch):** Inspected all 5 direct `fetch()` calls across the 3 model files; confirmed none passed `signal: AbortSignal.timeout(...)`, `redirect: "manual"`, or wrapped `fetch()` rejections in `UpstreamError(502)`, and confirmed `inferencePortImageModel.ts` invoked unbounded `await response.text()`.
- **GREEN (after patch):** Added Vitest regression suite `gen.pollinations.ai/test/image/direct-fetch-hardening.test.ts` and ran offline assertions verifying:
  - All 5 calls pass `redirect: "manual"` and a timeout `AbortSignal`.
  - Timeout/network failures wrap cleanly into `UpstreamError(502)`.
  - `readBoundedErrorBody` caps an infinite `ReadableStream` at exactly `65,536` bytes (`64 KiB`) and cancels the underlying stream (`cancelled === true`).

## Remediation
- **`azureFluxKontextModel.ts`**: Exported `AZURE_IMAGE_TIMEOUT_MS = 120_000`; added `redirect: "manual"`, `signal: AbortSignal.timeout(AZURE_IMAGE_TIMEOUT_MS)`, and `.catch(...) -> UpstreamError(502, { requestUrl, cause })` to `callAzureFluxKontext`, `callAzureFlux11Pro`, and `callAzureFlux2`.
- **`azureMaiImageModel.ts`**: Imported `AZURE_IMAGE_TIMEOUT_MS`; added `redirect: "manual"`, `signal: AbortSignal.timeout(AZURE_IMAGE_TIMEOUT_MS)`, and `.catch(...) -> UpstreamError(502)` to `callAzureMaiImage`.
- **`inferencePortImageModel.ts`**: Added `INFERENCEPORT_IMAGE_TIMEOUT_MS = 120_000`, `MAX_ERROR_BODY_BYTES = 64 * 1024`, and `readBoundedErrorBody(response)` (caps error body reads at 64 KiB and cancels the stream in `finally`), plus `redirect: "manual"`, `signal: AbortSignal.timeout(INFERENCEPORT_IMAGE_TIMEOUT_MS)`, and `.catch(...) -> UpstreamError(502)` on `callInferencePortImage`.
- **`gen.pollinations.ai/test/image/direct-fetch-hardening.test.ts`**: Added regression tests covering all four hardening controls.
