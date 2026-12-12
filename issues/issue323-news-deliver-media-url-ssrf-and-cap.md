# Issue 323 — News Pipeline Media URL SSRF, Unrestricted Redirects, and Unbounded Download

- **Severity:** High
- **Target:** `operations/news/scripts/common.py`, `operations/news/scripts/deliver.py`
- **Base commit:** `upstream/main` (`43784088`)
- **Branch:** `solution318-news-deliver-media-url-ssrf-and-cap` (`c570788d`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/362

## Root Cause
1. `operations/news/scripts/common.py` persisted `response.links.get("enclosure", {}).get("url")` without validating scheme, host, port, or credentials.
2. `operations/news/scripts/deliver.py` passed stored image URLs directly into `requests.head(url, timeout=10, allow_redirects=True)` (`pictures_load`) and `requests.get(url, timeout=30)` (`download`, with default `allow_redirects=True` and unbounded `resp.content` read into memory), as well as Buffer GraphQL asset fields (`buffer_post`).

## Safe Offline Verification
- Added `DeliverMediaUrlGuardTests` in `operations/news/scripts/test_news.py` mocking `requests.head` and `requests.get` to verify strict allowlist enforcement (`https://media.pollinations.ai/...` and `https://raw.githubusercontent.com/pollinations/pollinations/...` without credentials, custom ports, or dot-segment traversal), `allow_redirects=False`, and the 10 MiB streaming cap.
- Command: `(cd operations/news/scripts && python3 -m unittest test_news)` -> `76/76` passing (`$0` live spend).

## Fix
- Added `ALLOWED_MEDIA_HOSTS`, `ALLOWED_RAW_GITHUB_PREFIX`, `MAX_IMAGE_BYTES = 10 * 1024 * 1024`, and `is_allowed_media_url(url)` in `operations/news/scripts/common.py`.
- Enforced `is_allowed_media_url` in `common.py:generate_image`, `deliver.py:pictures_load`, `deliver.py:buffer_post`, and `deliver.py:download`.
- Disabled redirects (`allow_redirects=False`) in `pictures_load` and `download`, and switched `download()` to streaming (`stream=True`) with a 10 MiB hard cap and safe cleanup.
