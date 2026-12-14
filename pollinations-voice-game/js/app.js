/* ==========================================================================
   BOL! — Pollinations Voice Arcade Main Controller (V2 Anti-Echo Studio)
   ========================================================================== */

(() => {
  const cfg = window.BOL_CONFIG;
  const auth = window.BOL_AUTH;
  const voice = window.BOL_VOICE;

  const state = {
    game: "antakshari", // 'antakshari' | 'companion' | 'english'
    model: cfg.DEFAULT_MODEL,
    voice: "coral",
    micMode: "auto", // 'auto' (Smart Anti-Echo) | 'ptt' (Hold to Talk)

    // Game 1: Antakshari & Chain Arena
    antakshariMode: "songs", // 'songs' | 'words' | 'movies'
    antakshariLang: "desi", // 'desi' | 'english'
    antakshariBlitz: false,
    currentLetter: "M",
    streak: 0,
    score: 0,
    roundCount: 0,
    turnSecondsLeft: 12,
    turnTimerId: null,

    // Game 2: Talk With Your AI
    persona: "dost",
    companionLang: "hinglish",

    // Game 3: Improve Your English
    englishScenario: "fluency",
    customTopic: "",
    fillerCount: 0,
    userWordCount: 0,
    userTalkMs: 0, // ONLY increments while USER is actively speaking!
    talkTrackerId: null,

    // Conversation transcript history (keyed by responseId to prevent duplicates)
    transcript: [],
    aiBubblesById: new Map(),
    finalizedAiIds: new Set(),
  };

  const $ = (id) => document.getElementById(id);

  // ---------- DOM Init ----------
  function initSelectors() {
    const modelSel = $("modelSelect");
    modelSel.innerHTML = cfg.MODELS.map(
      (m) => `<option value="${m.id}">${m.label}</option>`,
    ).join("");
    modelSel.value = state.model;
    modelSel.addEventListener("change", () => {
      state.model = modelSel.value;
      if (voice.isConnected()) {
        addSystemMsg(`Switched model to ${state.model}. Reconnecting…`);
        restartCall();
      }
    });

    const voiceSel = $("voiceSelect");
    voiceSel.innerHTML = cfg.VOICES.map(
      (v) => `<option value="${v.id}">${v.label}</option>`,
    ).join("");
    voiceSel.value = state.voice;
    voiceSel.addEventListener("change", () => {
      state.voice = voiceSel.value;
      if (voice.isConnected()) {
        addSystemMsg(`Voice switched to ${state.voice}. Reconnecting…`);
        restartCall();
      }
    });
  }

  function updateModeBadge() {
    $("activeModeBadge").textContent = cfg.getActiveModeBadge(state);
  }

  // ---------- Auth UI ----------
  async function refreshAuthUI() {
    const key = auth.getApiKey();
    const authBtn = $("authBtn");
    const balChip = $("balanceChip");
    const balText = $("balanceText");

    if (key) {
      authBtn.textContent = "Disconnect";
      authBtn.classList.remove("btn-lime");
      authBtn.classList.add("btn-warm");
      balChip.classList.remove("hidden");
      balText.textContent = "Checking…";

      const bal = await auth.fetchBalance(key);
      if (bal && typeof bal.balance === "number") {
        balText.textContent = `${bal.balance.toFixed(2)} Pollen`;
      } else {
        balText.textContent = "Connected";
      }
    } else {
      authBtn.textContent = "Sign in with Pollinations";
      authBtn.classList.add("btn-lime");
      authBtn.classList.remove("btn-warm");
      balChip.classList.add("hidden");
    }
  }

  function openAuthModal(errorMessage = "") {
    $("authModal").classList.remove("hidden");
    const errEl = $("authError");
    if (errorMessage) {
      errEl.textContent = errorMessage;
      errEl.classList.remove("hidden");
    } else {
      errEl.classList.add("hidden");
    }
    $("redirectUriHint").textContent = auth.getRedirectUri();
  }

  function closeAuthModal() {
    $("authModal").classList.add("hidden");
  }

  // ---------- Game Switching ----------
  function setGame(gameId) {
    if (state.game === gameId) return;
    if (voice.isConnected()) stopCall();
    stopTurnTimer();
    stopTalkTracker();

    state.game = gameId;
    document.querySelectorAll(".game-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.game === gameId);
    });

    $("panelAntakshari").classList.toggle("hidden", gameId !== "antakshari");
    $("panelCompanion").classList.toggle("hidden", gameId !== "companion");
    $("panelEnglish").classList.toggle("hidden", gameId !== "english");

    if (gameId === "companion") {
      const p = cfg.COMPANION_PERSONAS[state.persona];
      if (p) {
        state.voice = p.voice;
        $("voiceSelect").value = state.voice;
      }
    } else if (gameId === "english") {
      state.voice = "sage";
      $("voiceSelect").value = state.voice;
    } else {
      state.voice = "coral";
      $("voiceSelect").value = state.voice;
    }

    updateModeBadge();
    clearTranscript();
    addSystemMsg(`${cfg.getActiveModeBadge(state)} ready — hit Start Talking!`);
  }

  // ---------- Game 1: Antakshari & Chain Arena ----------
  function renderAntakshari() {
    const m = cfg.ANTAKSHARI_MODES[state.antakshariMode];
    $("antakshariRule").textContent = m.rule;
    $("currentLetterVal").textContent = state.currentLetter;
    $("streakVal").textContent = String(state.streak);
    $("scoreVal").textContent = String(state.score);
    $("roundVal").textContent = String(state.roundCount);

    document.querySelectorAll("[data-amode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.amode === state.antakshariMode);
    });
    document.querySelectorAll("[data-alang]").forEach((b) => {
      b.classList.toggle("active-lime", b.dataset.alang === state.antakshariLang);
    });
    $("blitzToggle").classList.toggle("active", state.antakshariBlitz);
    $("blitzToggle").textContent = state.antakshariBlitz ? "⚡ Blitz 12s: ON" : "Chill Pace";
    updateModeBadge();
  }

  function startTurnTimer() {
    stopTurnTimer();
    if (!state.antakshariBlitz) {
      $("turnTimerFill").style.width = "100%";
      return;
    }
    state.turnSecondsLeft = 12;
    $("turnTimerFill").style.width = "100%";
    state.turnTimerId = setInterval(() => {
      // Never count down while AI is speaking!
      if (voice.isAiBusy()) return;
      state.turnSecondsLeft = Math.max(0, state.turnSecondsLeft - 0.25);
      const pct = (state.turnSecondsLeft / 12) * 100;
      $("turnTimerFill").style.width = `${pct}%`;
      if (state.turnSecondsLeft <= 0) {
        stopTurnTimer();
        state.streak = 0;
        renderAntakshari();
        addSystemMsg("⏰ Time's up! Streak reset — drop your answer or tap Pass.");
      }
    }, 250);
  }

  function stopTurnTimer() {
    if (state.turnTimerId) {
      clearInterval(state.turnTimerId);
      state.turnTimerId = null;
    }
  }

  function extractNextLetterFromAi(text) {
    const patterns = [
      /letter\s+["'\[*]?([A-Za-z])["'\]*]?/i,
      /with\s+["'\[*]?([A-Za-z])["'\]*]?\b/i,
      /starts?\s+with\s+["'\[*]?([A-Za-z])["'\]*]?/i,
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m && m[1]) return m[1].toUpperCase();
    }
    return null;
  }

  function cycleRandomLetter() {
    const letters = "ABCDEFGHKLMNOPRSTVW";
    let next = letters[Math.floor(Math.random() * letters.length)];
    if (next === state.currentLetter) next = "A";
    state.currentLetter = next;
    renderAntakshari();
  }

  // ---------- Game 2: Talk With Your AI ----------
  function renderCompanion() {
    const grid = $("personaGrid");
    grid.innerHTML = Object.values(cfg.COMPANION_PERSONAS)
      .map(
        (p) => `
      <button type="button" class="persona-card ${state.persona === p.id ? "active" : ""}" data-persona="${p.id}">
        <div class="p-name">${p.name}</div>
        <div class="p-vibe">${p.vibe}</div>
      </button>`,
      )
      .join("");

    grid.querySelectorAll("[data-persona]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.persona = btn.dataset.persona;
        const p = cfg.COMPANION_PERSONAS[state.persona];
        if (p) {
          state.voice = p.voice;
          $("voiceSelect").value = state.voice;
        }
        renderCompanion();
        updateModeBadge();
        if (voice.isConnected()) restartCall();
      });
    });

    document.querySelectorAll("[data-clang]").forEach((b) => {
      b.classList.toggle("active-lime", b.dataset.clang === state.companionLang);
    });
  }

  function initStarters() {
    const wrap = $("starterChips");
    wrap.innerHTML = cfg.COMPANION_STARTERS.map(
      (s) => `<button type="button" class="starter-chip">${s}</button>`,
    ).join("");
    wrap.querySelectorAll(".starter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const text = btn.textContent;
        if (voice.isConnected()) {
          addTranscriptMsg("user", text);
          voice.sendTextTurn(text);
        } else {
          addSystemMsg(`Tap "Start Talking" first, then try: "${text}"`);
        }
      });
    });
  }

  // ---------- Game 3: Improve Your English ----------
  function renderEnglish() {
    const grid = $("scenarioGrid");
    grid.innerHTML = Object.values(cfg.ENGLISH_SCENARIOS)
      .map(
        (s) => `
      <button type="button" class="scenario-card ${state.englishScenario === s.id ? "active" : ""}" data-esc="${s.id}">
        <div class="s-title">${s.title}</div>
        <div class="s-desc">${s.desc}</div>
      </button>`,
      )
      .join("");

    grid.querySelectorAll("[data-esc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.englishScenario = btn.dataset.esc;
        renderEnglish();
        updateModeBadge();
        if (voice.isConnected()) restartCall();
      });
    });

    updateEnglishTelemetry();
  }

  function resetEnglishStats() {
    state.fillerCount = 0;
    state.userWordCount = 0;
    state.userTalkMs = 0;
    $("scorecardBox").classList.add("hidden");
    updateEnglishTelemetry();
  }

  /**
   * Tracks ONLY the user's actual speaking time (never ticks when AI is instructing or talking!)
   */
  function startTalkTracker() {
    stopTalkTracker();
    state.talkTrackerId = setInterval(() => {
      if (!voice.isConnected() || state.game !== "english") return;
      const levels = voice.getLevels();
      if (levels.userSpeakingNow) {
        state.userTalkMs += 250;
        updateEnglishTelemetry();
      }
    }, 250);
  }

  function stopTalkTracker() {
    if (state.talkTrackerId) {
      clearInterval(state.talkTrackerId);
      state.talkTrackerId = null;
    }
  }

  function updateEnglishTelemetry() {
    $("fillerVal").textContent = String(state.fillerCount);
    const totalSec = Math.floor(state.userTalkMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    $("sessionTimeVal").textContent = `${mins}:${String(secs).padStart(2, "0")}`;

    if (state.userWordCount >= 4 && state.userTalkMs >= 2500) {
      const wpm = Math.round((state.userWordCount / (state.userTalkMs / 1000)) * 60);
      $("wpmVal").textContent = `${Math.min(260, wpm)}`;
    } else {
      $("wpmVal").textContent = "—";
    }
  }

  function inspectUserEnglishUtterance(text) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    state.userWordCount += words.length;

    const matches = text.match(cfg.FILLER_REGEX);
    if (matches && matches.length > 0) {
      state.fillerCount += matches.length;
      const box = $("fillerStatBox");
      box.classList.remove("filler-flash");
      void box.offsetWidth;
      box.classList.add("filler-flash");
    }
    updateEnglishTelemetry();
  }

  async function generateLunaScorecard() {
    const apiKey = auth.getApiKey();
    if (!apiKey) {
      openAuthModal("Sign in with Pollinations Pay to run the GPT-6 Luna Scorecard.");
      return;
    }
    if (state.transcript.length < 2) {
      addSystemMsg("Speak for a couple of turns first, then tap GPT-6 Luna Scorecard!");
      return;
    }

    const btn = $("scorecardBtn");
    btn.disabled = true;
    btn.textContent = "Analyzing with GPT-6 Luna…";

    const convoText = state.transcript
      .map((t) => `${t.role === "user" ? "SPEAKER" : "COACH"}: ${t.text}`)
      .join("\n")
      .slice(-6000);

    const scenario = cfg.ENGLISH_SCENARIOS[state.englishScenario]?.title || "English Fluency";
    const prompt = [
      `You are an elite executive speech & English fluency coach evaluating a live voice practice session.`,
      `Scenario: ${scenario}${state.customTopic ? ` (Topic: ${state.customTopic})` : ""}`,
      `Detected filler utterances (um/uh/like/actually/basically/you know): ${state.fillerCount}`,
      `User speaking time: ${Math.round(state.userTalkMs / 1000)} seconds, words spoken: ${state.userWordCount}`,
      `Transcript:\n${convoText}`,
      `Return ONLY valid JSON with this exact shape (no markdown fences):`,
      `{`,
      `  "fluencyScore": 0-100,`,
      `  "confidenceScore": 0-100,`,
      `  "fillerControlScore": 0-100,`,
      `  "summary": "2-sentence encouraging, specific assessment",`,
      `  "upgrades": ["Instead of '...' -> Try '...'", "..."],`,
      `  "nextDrill": "One concrete 60-second drill for their next round"`,
      `}`,
    ].join("\n");

    try {
      const res = await fetch(`${cfg.API_BASE}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.ANALYSIS_MODEL,
          messages: [
            { role: "system", content: "Return strictly valid JSON matching the requested schema." },
            { role: "user", content: prompt },
          ],
          temperature: 0.4,
        }),
      });
      const data = await res.json();
      const raw = data?.choices?.[0]?.message?.content || "";
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("Unexpected response from GPT-6 Luna.");
      renderScorecard(JSON.parse(jsonMatch[0]));
    } catch (err) {
      addSystemMsg(`Scorecard error: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "✨ Get GPT-6 Luna Scorecard";
    }
  }

  function renderScorecard(r) {
    const clamp = (n) => Math.max(0, Math.min(100, Number(n) || 75));
    const f = clamp(r.fluencyScore);
    const c = clamp(r.confidenceScore);
    const fc = clamp(r.fillerControlScore);

    $("scFluency").textContent = `${f}/100`;
    $("scFluencyBar").style.width = `${f}%`;
    $("scConfidence").textContent = `${c}/100`;
    $("scConfidenceBar").style.width = `${c}%`;
    $("scFiller").textContent = `${fc}/100`;
    $("scFillerBar").style.width = `${fc}%`;
    $("scSummary").textContent = r.summary || "Strong practice session!";

    const list = $("scUpgrades");
    const upgrades = Array.isArray(r.upgrades) && r.upgrades.length
      ? r.upgrades.slice(0, 3)
      : ["Pause silently for half a second instead of saying 'um' or 'like'."];
    list.innerHTML = "";
    upgrades.forEach((u) => {
      const li = document.createElement("li");
      li.textContent = u;
      list.appendChild(li);
    });

    $("scDrill").textContent = r.nextDrill || "Deliver a crisp 45-second summary without using 'actually' or 'basically'.";
    $("scorecardBox").classList.remove("hidden");
  }

  // ---------- Transcript Feed (Deduplicated by responseId!) ----------
  function clearTranscript() {
    state.transcript = [];
    state.aiBubblesById.clear();
    state.finalizedAiIds.clear();
    $("transcriptBox").innerHTML = "";
  }

  function addSystemMsg(text) {
    const box = $("transcriptBox");
    const el = document.createElement("div");
    el.className = "msg sys";
    el.textContent = text;
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  }

  function addTranscriptMsg(role, text) {
    state.transcript.push({ role, text });
    const box = $("transcriptBox");
    const el = document.createElement("div");
    el.className = `msg ${role}`;
    const who = document.createElement("div");
    who.className = "msg-who";
    who.textContent = role === "user" ? "You" : "BOL! AI";
    const body = document.createElement("div");
    body.textContent = text;
    el.appendChild(who);
    el.appendChild(body);
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
    return body;
  }

  function upsertAiBubble(responseId, fullText) {
    let body = state.aiBubblesById.get(responseId);
    const box = $("transcriptBox");
    if (!body) {
      const el = document.createElement("div");
      el.className = "msg ai";
      const who = document.createElement("div");
      who.className = "msg-who";
      who.textContent = "BOL! AI";
      body = document.createElement("div");
      body.textContent = fullText;
      el.appendChild(who);
      el.appendChild(body);
      box.appendChild(el);
      state.aiBubblesById.set(responseId, body);
    } else {
      body.textContent = fullText;
    }
    box.scrollTop = box.scrollHeight;
  }

  // ---------- Voice Console Controls & Turn Banner ----------
  function updateCallButtons() {
    const live = voice.isConnected();
    const isPtt = state.micMode === "ptt";
    const aiBusy = voice.isAiBusy();

    $("startCallBtn").classList.toggle("hidden", live);
    $("liveControlsRow").classList.toggle("hidden", !live);
    $("pttBtn").classList.toggle("hidden", !live || !isPtt);

    if (live) {
      $("muteBtn").textContent = voice.isMuted() ? "🔇 Unmute" : "🎙️ Mute";
      $("muteBtn").classList.toggle("btn-coral", voice.isMuted());
      $("muteBtn").classList.toggle("btn-warm", !voice.isMuted());
      $("interruptBtn").disabled = !aiBusy;
    }

    document.querySelectorAll("[data-micmode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.micmode === state.micMode);
    });
  }

  function setStatus(kind, label) {
    $("voiceStatusText").textContent = label;
    const dot = $("voiceStatusDot");
    dot.className = "status-dot";
    if (kind === "live" || kind === "user-speaking") dot.classList.add("live");
    if (kind === "speaking") dot.classList.add("speaking");
    if (kind === "connecting") dot.classList.add("connecting");
    if (kind === "muted") dot.classList.add("muted");
  }

  async function startCall() {
    const apiKey = auth.getApiKey();
    if (!apiKey) {
      openAuthModal("Sign in with Pollinations Pay (BYOP) to start a live voice session.");
      return;
    }

    state.customTopic = $("customTopicInput")?.value || "";
    if (state.game === "english") {
      resetEnglishStats();
      startTalkTracker();
    }

    const langHint =
      state.game === "english"
        ? "en-US"
        : state.game === "companion" && state.companionLang === "english"
          ? "en-US"
          : "en-IN";

    clearTranscript();
    addSystemMsg(`Connected to ${cfg.getActiveModeBadge(state)} (${state.micMode === "ptt" ? "Hold-to-Talk" : "Anti-Echo Auto"})`);

    try {
      await voice.start({
        apiKey,
        model: state.model,
        voice: state.voice,
        instructions: cfg.buildInstructions(state),
        langHint,
        mode: state.micMode,
      });
      updateCallButtons();
    } catch (err) {
      setStatus("idle", "Connection failed");
      addSystemMsg(`Could not start voice call: ${err.message}`);
      updateCallButtons();
    }
  }

  async function stopCall() {
    await voice.stop();
    stopTurnTimer();
    stopTalkTracker();
    updateCallButtons();
  }

  async function restartCall() {
    await stopCall();
    await startCall();
  }

  // ---------- Wire Voice Engine Events ----------
  voice.setCallbacks({
    onStatus: (kind, label) => setStatus(kind, label),
    onGateChange: () => updateCallButtons(),
    onAiDelta: (responseId, _delta, fullText) => {
      upsertAiBubble(responseId, fullText);
    },
    onAiDone: (responseId, fullText) => {
      if (state.finalizedAiIds.has(responseId)) return;
      state.finalizedAiIds.add(responseId);
      upsertAiBubble(responseId, fullText);
      state.transcript.push({ role: "ai", text: fullText });

      if (state.game === "antakshari") {
        const nextL = extractNextLetterFromAi(fullText);
        if (nextL) {
          state.currentLetter = nextL;
          renderAntakshari();
        }
        startTurnTimer();
      }
    },
    onUserTranscript: (text) => {
      addTranscriptMsg("user", text);
      if (state.game === "antakshari") {
        stopTurnTimer();
        state.roundCount += 1;
        state.streak += 1;
        state.score += 10 + state.streak * 2;
        renderAntakshari();
      } else if (state.game === "english") {
        inspectUserEnglishUtterance(text);
      }
    },
    onUserInterim: () => {
      if (state.game === "antakshari") stopTurnTimer();
    },
    onBargeIn: () => {
      updateCallButtons();
    },
    onError: (msg) => {
      addSystemMsg(`⚠️ ${msg}`);
    },
    onClose: (reason) => {
      stopTurnTimer();
      stopTalkTracker();
      updateCallButtons();
      setStatus("idle", "Mic off — tap Start Talking");
      addSystemMsg(`Voice session stopped (${reason}).`);
    },
  });

  // ---------- Live Reactive Canvas Waveform Visualizer ----------
  function startVisualizer() {
    const canvas = $("waveCanvas");
    const ctx = canvas.getContext("2d");
    const BARS = 38;
    const heights = new Float32Array(BARS).fill(0.08);

    function resize() {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(300, Math.floor(rect.width * window.devicePixelRatio));
      canvas.height = Math.max(120, Math.floor(rect.height * window.devicePixelRatio));
    }
    resize();
    window.addEventListener("resize", resize);

    let tick = 0;
    function frame() {
      tick += 0.06;
      const lv = voice.getLevels();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Update live mic level meter bar
      const meterEl = $("micMeterFill");
      if (meterEl) {
        const pct = Math.min(100, Math.round((lv.gated ? 0 : lv.mic) * 100));
        meterEl.style.width = `${pct}%`;
      }

      ctx.strokeStyle = "rgba(251, 247, 238, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      const activeEnergy = lv.aiSpeaking ? lv.ai : lv.mic;
      const barGap = w / BARS;
      const barW = Math.max(4, barGap * 0.54);

      for (let i = 0; i < BARS; i++) {
        const distCenter = 1 - Math.abs((i - (BARS - 1) / 2) / ((BARS - 1) / 2));
        const wave = Math.sin(tick * 2.2 + i * 0.45) * 0.5 + 0.5;
        const idle = lv.connected ? 0.08 + wave * 0.05 : 0.05 + wave * 0.025;
        const target = idle + activeEnergy * distCenter * (0.55 + wave * 0.65);
        heights[i] += (target - heights[i]) * 0.22;

        const barH = Math.min(h * 0.82, Math.max(6, heights[i] * h));
        const x = i * barGap + (barGap - barW) / 2;
        const y = (h - barH) / 2;

        if (!lv.connected || lv.muted) {
          ctx.fillStyle = "rgba(251, 247, 238, 0.25)";
        } else if (lv.aiSpeaking) {
          ctx.fillStyle = i % 2 === 0 ? "#FF4D2E" : "#FF9F1C";
        } else if (lv.gated) {
          ctx.fillStyle = "rgba(255, 159, 28, 0.45)";
        } else {
          ctx.fillStyle = i % 2 === 0 ? "#C8F135" : "#60A5FA";
        }

        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, barW / 2);
        ctx.fill();
      }

      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ---------- Event Wiring ----------
  function bindEvents() {
    // Settings drawer toggle
    $("settingsToggleBtn").addEventListener("click", () => {
      $("settingsBar").classList.toggle("hidden");
    });

    // Game tabs
    document.querySelectorAll(".game-tab").forEach((btn) => {
      btn.addEventListener("click", () => setGame(btn.dataset.game));
    });

    // Mic mode pills (Auto Anti-Echo vs Hold-to-Talk)
    document.querySelectorAll("[data-micmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.micMode = btn.dataset.micmode;
        voice.setMicMode(state.micMode);
        updateCallButtons();
      });
    });

    // Antakshari controls
    document.querySelectorAll("[data-amode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.antakshariMode = btn.dataset.amode;
        state.currentLetter = cfg.ANTAKSHARI_MODES[state.antakshariMode].defaultLetter;
        state.streak = 0;
        renderAntakshari();
        if (voice.isConnected()) restartCall();
      });
    });

    document.querySelectorAll("[data-alang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.antakshariLang = btn.dataset.alang;
        renderAntakshari();
        if (voice.isConnected()) restartCall();
      });
    });

    $("blitzToggle").addEventListener("click", () => {
      state.antakshariBlitz = !state.antakshariBlitz;
      renderAntakshari();
      if (!state.antakshariBlitz) stopTurnTimer();
    });

    $("newLetterBtn").addEventListener("click", () => {
      cycleRandomLetter();
      if (voice.isConnected()) {
        voice.sendTextTurn(`Let's switch to a fresh letter: ${state.currentLetter}!`);
      }
    });

    $("hintBtn").addEventListener("click", () => {
      if (!voice.isConnected()) {
        addSystemMsg("Tap Start Talking first to ask for a hint!");
        return;
      }
      addTranscriptMsg("user", "Give me a quick hint!");
      voice.sendTextTurn(`Give me a fun quick hint for letter ${state.currentLetter}, don't spoil the full answer!`);
    });

    $("passBtn").addEventListener("click", () => {
      state.streak = 0;
      cycleRandomLetter();
      if (voice.isConnected()) {
        addTranscriptMsg("user", "Pass! New letter.");
        voice.sendTextTurn(`I pass this turn! Give me a fresh round starting with letter ${state.currentLetter}.`);
      }
    });

    // Companion language pills
    document.querySelectorAll("[data-clang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.companionLang = btn.dataset.clang;
        renderCompanion();
        if (voice.isConnected()) restartCall();
      });
    });

    // English Coach controls
    $("scorecardBtn").addEventListener("click", generateLunaScorecard);
    $("customTopicInput").addEventListener("change", () => {
      state.customTopic = $("customTopicInput").value.trim();
    });

    // Voice Console controls
    $("startCallBtn").addEventListener("click", startCall);
    $("stopMicBtn").addEventListener("click", stopCall);

    $("muteBtn").addEventListener("click", () => {
      voice.setMuted(!voice.isMuted());
      updateCallButtons();
    });

    $("interruptBtn").addEventListener("click", () => {
      voice.interruptAi();
      updateCallButtons();
    });

    // Push-to-Talk button (mouse + touch)
    const pttBtn = $("pttBtn");
    const onPttDown = (e) => {
      e.preventDefault();
      pttBtn.classList.add("ptt-active");
      voice.startPtt();
    };
    const onPttUp = (e) => {
      e.preventDefault();
      pttBtn.classList.remove("ptt-active");
      voice.endPtt();
    };
    pttBtn.addEventListener("pointerdown", onPttDown);
    pttBtn.addEventListener("pointerup", onPttUp);
    pttBtn.addEventListener("pointerleave", onPttUp);
    pttBtn.addEventListener("pointercancel", onPttUp);

    // Spacebar: Hold-to-Talk in PTT mode, or Interrupt/Mute in Auto mode
    let spaceHeld = false;
    window.addEventListener("keydown", (e) => {
      if (
        e.code !== "Space" ||
        !voice.isConnected() ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
      ) {
        return;
      }
      e.preventDefault();
      if (state.micMode === "ptt") {
        if (!spaceHeld) {
          spaceHeld = true;
          pttBtn.classList.add("ptt-active");
          voice.startPtt();
        }
      } else if (!e.repeat) {
        if (voice.isAiBusy()) {
          voice.interruptAi();
        } else {
          voice.setMuted(!voice.isMuted());
        }
        updateCallButtons();
      }
    });

    window.addEventListener("keyup", (e) => {
      if (e.code === "Space" && spaceHeld) {
        spaceHeld = false;
        pttBtn.classList.remove("ptt-active");
        voice.endPtt();
      }
    });

    // Quick text nudge
    $("nudgeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("nudgeInput");
      const val = input.value.trim();
      if (!val) return;
      if (!voice.isConnected()) {
        addSystemMsg("Tap Start Talking to connect the live voice session first.");
        return;
      }
      input.value = "";
      addTranscriptMsg("user", val);
      if (state.game === "english") inspectUserEnglishUtterance(val);
      if (state.game === "antakshari") {
        stopTurnTimer();
        state.roundCount += 1;
        state.streak += 1;
        state.score += 10 + state.streak * 2;
        renderAntakshari();
      }
      voice.sendTextTurn(val);
    });

    // Auth Modal
    $("authBtn").addEventListener("click", () => {
      if (auth.getApiKey()) {
        stopCall();
        auth.disconnect();
        refreshAuthUI();
        addSystemMsg("Disconnected Pollinations account.");
      } else {
        openAuthModal();
      }
    });

    $("closeAuthBtn").addEventListener("click", closeAuthModal);
    $("authModal").addEventListener("click", (e) => {
      if (e.target === $("authModal")) closeAuthModal();
    });

    $("oauthAppBtn").addEventListener("click", () => auth.startLogin(true));
    $("oauthQuickBtn").addEventListener("click", () => auth.startLogin(false));

    $("manualKeyForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const k = $("manualKeyInput").value.trim();
      if (!k) return;
      auth.setApiKey(k);
      $("manualKeyInput").value = "";
      closeAuthModal();
      await refreshAuthUI();
      addSystemMsg("Session API key connected.");
    });
  }

  // ---------- Boot ----------
  async function boot() {
    initSelectors();
    renderAntakshari();
    renderCompanion();
    initStarters();
    renderEnglish();
    updateModeBadge();
    bindEvents();
    startVisualizer();

    const cb = await auth.handleCallback();
    if (!cb.ok && cb.error) {
      openAuthModal(
        `Sign-in note: ${cb.error}. Use "Quick Connect (Works on Any Redirect URI)" below for instant access!`,
      );
    }
    await refreshAuthUI();
    updateCallButtons();
    addSystemMsg("Pick a game, choose Anti-Echo Auto or Hold-to-Talk, and hit Start Talking!");
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
