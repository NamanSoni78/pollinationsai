/* ==========================================================================
   BOL! — Pollinations Pay (BYOP) OAuth 2.1 PKCE Auth Module
   Stores user-authorized keys strictly in sessionStorage (never localStorage).
   ========================================================================== */

window.BOL_AUTH = (() => {
  const SESSION_KEY = "bol_pollinations_api_key";
  const PKCE_VERIFIER_KEY = "bol_pkce_verifier";
  const PKCE_STATE_KEY = "bol_pkce_state";
  const PKCE_CLIENT_KEY = "bol_pkce_client_id";

  function base64UrlEncode(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function randomToken(byteLen = 32) {
    const arr = new Uint8Array(byteLen);
    crypto.getRandomValues(arr);
    return base64UrlEncode(arr);
  }

  async function sha256Challenge(verifier) {
    const data = new TextEncoder().encode(verifier);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return base64UrlEncode(new Uint8Array(digest));
  }

  function getRedirectUri() {
    // Strip query & hash so redirect_uri is clean and deterministic
    return `${window.location.origin}${window.location.pathname}`;
  }

  function getApiKey() {
    return sessionStorage.getItem(SESSION_KEY) || "";
  }

  function setApiKey(key) {
    const cleaned = (key || "").trim();
    if (cleaned) {
      sessionStorage.setItem(SESSION_KEY, cleaned);
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }

  function disconnect() {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(PKCE_STATE_KEY);
    sessionStorage.removeItem(PKCE_CLIENT_KEY);
  }

  /**
   * Starts OAuth 2.1 PKCE Authorization Code flow with Pollinations Pay.
   * @param {boolean} useAppKey - When true, attaches client_id=pk_... for BYOP attribution.
   *                              When false, uses keyless BYOP OAuth (works on any redirect URI).
   */
  async function startLogin(useAppKey = true) {
    const cfg = window.BOL_CONFIG;
    const verifier = randomToken(32);
    const challenge = await sha256Challenge(verifier);
    const state = randomToken(16);
    const redirectUri = getRedirectUri();

    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    sessionStorage.setItem(PKCE_STATE_KEY, state);
    sessionStorage.setItem(PKCE_CLIENT_KEY, useAppKey ? cfg.APP_KEY : "");

    const params = new URLSearchParams({
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "usage profile",
      models: "realtime,text",
      budget: "5",
      expiry: "7",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    if (useAppKey && cfg.APP_KEY) {
      params.set("client_id", cfg.APP_KEY);
    }

    window.location.href = `${cfg.AUTH_BASE}/authorize?${params.toString()}`;
  }

  /**
   * Handles OAuth redirect callback (`?code=...&state=...` or legacy `#api_key=...`).
   */
  async function handleCallback() {
    const cfg = window.BOL_CONFIG;

    // 1. Check OAuth authorization code in query params
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const returnedState = params.get("state");
    const oauthError = params.get("error");
    const oauthErrorDesc = params.get("error_description");

    if (oauthError) {
      window.history.replaceState({}, "", getRedirectUri());
      return {
        ok: false,
        error: oauthErrorDesc || oauthError,
        code: oauthError,
      };
    }

    if (code) {
      const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
      const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
      const usedClientId = sessionStorage.getItem(PKCE_CLIENT_KEY) || "";
      window.history.replaceState({}, "", getRedirectUri());

      if (!verifier || (expectedState && returnedState !== expectedState)) {
        return { ok: false, error: "OAuth state mismatch. Please try signing in again." };
      }

      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: getRedirectUri(),
        code_verifier: verifier,
      });
      if (usedClientId) {
        body.set("client_id", usedClientId);
      }

      try {
        const res = await fetch(`${cfg.AUTH_BASE}/api/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.access_token) {
          return {
            ok: false,
            error: data.error_description || data.error || `Token exchange failed (HTTP ${res.status})`,
          };
        }
        setApiKey(data.access_token);
        sessionStorage.removeItem(PKCE_VERIFIER_KEY);
        sessionStorage.removeItem(PKCE_STATE_KEY);
        sessionStorage.removeItem(PKCE_CLIENT_KEY);
        return { ok: true, key: data.access_token };
      } catch (err) {
        return { ok: false, error: `Network error exchanging token: ${err.message}` };
      }
    }

    // 2. Fallback: support implicit `#api_key=...` fragment if returned
    if (window.location.hash && window.location.hash.includes("api_key=")) {
      const hashParams = new URLSearchParams(window.location.hash.slice(1));
      const key = hashParams.get("api_key");
      window.history.replaceState({}, "", getRedirectUri());
      if (key) {
        setApiKey(key);
        return { ok: true, key };
      }
    }

    return { ok: true, key: getApiKey() };
  }

  /**
   * Fetch user's Pollen balance using the bundled Pollinations SDK.
   */
  async function fetchBalance(apiKey) {
    if (!apiKey) return null;
    try {
      if (window.Pollinations && typeof window.Pollinations.getBalance === "function") {
        const bal = await window.Pollinations.getBalance({ apiKey });
        return bal;
      }
      const res = await fetch(`${window.BOL_CONFIG.API_BASE}/account/balance`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  return {
    getApiKey,
    setApiKey,
    disconnect,
    startLogin,
    handleCallback,
    fetchBalance,
    getRedirectUri,
  };
})();
