/* ==========================================================================
   BOL! — Studio-Grade Full-Duplex / Anti-Echo Voice Engine (@pollinations/sdk)
   - Smart Auto Anti-Echo Gate: hard-blocks mic upload while AI is speaking +
     550ms room-echo tail guard + input_audio_buffer.clear before reopening!
   - Push-to-Talk (PTT) Mode: server turn_detection=null, hold button or Space
     to talk/sing with 0% echo and 0% accidental cutoffs.
   - True hardware mic mute (track.enabled = false) & full hardware release on Stop.
   - Accurate user-only vocal activity detection for Talk Time telemetry.
   ========================================================================== */

window.BOL_VOICE = (() => {
  const SAMPLE_RATE = 24000;
  const ECHO_TAIL_GUARD_MS = 550;
  const SPEECH_RMS_THRESHOLD = 0.024;

  let session = null;
  let audioCtx = null;
  let micStream = null;
  let sourceNode = null;
  let processorNode = null;
  let sinkDest = null;
  let speakerEl = null;

  let playAt = 0;
  let activeNodes = [];
  let connected = false;
  let muted = false;

  // Mic Mode: 'auto' (Smart Anti-Echo Gate) | 'ptt' (Hold to Talk)
  let micMode = "auto";
  let pttPressed = false;
  let pttHasAudio = false;

  // Echo Gate State
  let aiResponseInFlight = false;
  let aiAudioPlaying = false;
  let echoGuardUntil = 0;
  let echoReopenTimer = null;

  // Live audio levels for Canvas visualizer & Talk Time (0..1)
  let micLevel = 0;
  let aiLevel = 0;
  let userSpeakingNow = false;

  // Response tracking (prevents duplicate transcript bubbles!)
  let activeResponseId = 0;
  let activeResponseText = "";

  // Progressive browser SpeechRecognition sidecar (for live user captions & filler detection)
  let recognition = null;
  let recognitionLang = "en-IN";
  let recognitionWanted = false;
  let recognitionRunning = false;

  let callbacks = {
    onStatus: () => {},
    onAiDelta: () => {},
    onAiDone: () => {},
    onUserTranscript: () => {},
    onUserInterim: () => {},
    onBargeIn: () => {},
    onError: () => {},
    onClose: () => {},
    onGateChange: () => {},
  };

  function setCallbacks(cbs) {
    callbacks = { ...callbacks, ...cbs };
  }

  function isAiBusy() {
    return aiResponseInFlight || aiAudioPlaying || Date.now() < echoGuardUntil;
  }

  function canUploadMicAudio() {
    if (!connected || !session || muted) return false;
    if (micMode === "ptt") {
      return pttPressed && !aiAudioPlaying;
    }
    // Smart Auto Anti-Echo Gate: NEVER stream mic while AI is speaking or during echo tail
    return !isAiBusy();
  }

  function getLevels() {
    aiLevel *= aiAudioPlaying ? 0.9 : 0.78;
    const gated = !canUploadMicAudio();
    return {
      mic: gated ? 0 : micLevel,
      rawMic: muted ? 0 : micLevel,
      ai: aiLevel,
      connected,
      aiSpeaking: aiAudioPlaying || aiResponseInFlight,
      muted,
      gated,
      micMode,
      pttPressed,
      userSpeakingNow: !gated && userSpeakingNow,
    };
  }

  function syncSpeechRecognition() {
    if (!recognitionWanted || !connected) {
      pauseSpeechRecognition();
      return;
    }
    if (canUploadMicAudio()) {
      resumeSpeechRecognition();
    } else {
      pauseSpeechRecognition();
    }
  }

  function initSpeechRecognition(langHint) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    recognitionLang = langHint || "en-IN";
    recognitionWanted = true;
    syncSpeechRecognition();
  }

  function resumeSpeechRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || recognitionRunning || !connected || !canUploadMicAudio()) return;
    try {
      recognition = new SR();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = recognitionLang;
      recognitionRunning = true;

      recognition.onresult = (event) => {
        // Double-check gate so AI speaker echo NEVER enters user captions or filler count
        if (!canUploadMicAudio()) return;
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript?.trim() || "";
          if (!text) continue;
          if (event.results[i].isFinal) {
            callbacks.onUserTranscript(text);
          } else {
            interim += (interim ? " " : "") + text;
          }
        }
        if (interim) callbacks.onUserInterim(interim);
      };

      recognition.onerror = () => {
        recognitionRunning = false;
      };

      recognition.onend = () => {
        recognitionRunning = false;
        if (recognitionWanted && connected && canUploadMicAudio()) {
          setTimeout(() => {
            if (recognitionWanted && connected && canUploadMicAudio()) {
              resumeSpeechRecognition();
            }
          }, 180);
        }
      };

      recognition.start();
    } catch {
      recognitionRunning = false;
      recognition = null;
    }
  }

  function pauseSpeechRecognition() {
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.abort();
      } catch {}
      recognition = null;
    }
    recognitionRunning = false;
  }

  function scheduleEchoGateReopen() {
    if (echoReopenTimer) {
      clearTimeout(echoReopenTimer);
      echoReopenTimer = null;
    }
    if (!connected) return;
    if (aiResponseInFlight || aiAudioPlaying) return;

    echoGuardUntil = Date.now() + ECHO_TAIL_GUARD_MS;
    callbacks.onGateChange({ aiBusy: true, reason: "echo-guard" });

    echoReopenTimer = setTimeout(() => {
      echoReopenTimer = null;
      if (!connected || aiResponseInFlight || aiAudioPlaying) return;
      echoGuardUntil = 0;

      // Clear server-side input buffer so zero stray speaker noise leaks in
      try {
        session?.send({ type: "input_audio_buffer.clear" });
      } catch {}

      callbacks.onGateChange({ aiBusy: false, reason: "your-turn" });
      if (muted) {
        callbacks.onStatus("muted", "Mic muted — tap Unmute to speak");
      } else if (micMode === "ptt") {
        callbacks.onStatus("live", "Your turn — Hold Mic or Space to speak");
      } else {
        callbacks.onStatus("live", "Your turn — Mic is live!");
      }
      syncSpeechRecognition();
    }, ECHO_TAIL_GUARD_MS);
  }

  function flushPlayback() {
    for (const node of activeNodes) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {}
    }
    activeNodes = [];
    playAt = 0;
    aiAudioPlaying = false;
    aiLevel = 0;
  }

  function schedulePcm16(base64Audio) {
    if (!audioCtx || !sinkDest) return;
    const samples = window.Pollinations.base64ToPcm16(base64Audio);
    if (!samples || !samples.length) return;

    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 4) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length / 4));
    aiLevel = Math.min(1, rms * 3.6);

    if (!aiAudioPlaying) {
      aiAudioPlaying = true;
      pauseSpeechRecognition();
      callbacks.onGateChange({ aiBusy: true, reason: "ai-speaking" });
    }

    const buffer = audioCtx.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(sinkDest);

    const now = audioCtx.currentTime;
    const startAt = Math.max(now + 0.015, playAt);
    playAt = startAt + buffer.duration;

    activeNodes.push(src);
    src.onended = () => {
      activeNodes = activeNodes.filter((n) => n !== src);
      if (activeNodes.length === 0) {
        aiAudioPlaying = false;
        aiLevel = 0;
        scheduleEchoGateReopen();
      }
    };
    src.start(startAt);
  }

  /**
   * Explicit user-triggered Interrupt AI (cuts AI audio cleanly & opens mic immediately)
   */
  function interruptAi() {
    if (!connected || !session) return;
    if (echoReopenTimer) {
      clearTimeout(echoReopenTimer);
      echoReopenTimer = null;
    }
    flushPlayback();
    aiResponseInFlight = false;
    echoGuardUntil = 0;

    try {
      session.send({ type: "response.cancel" });
      session.send({ type: "input_audio_buffer.clear" });
    } catch {}

    callbacks.onBargeIn();
    callbacks.onGateChange({ aiBusy: false, reason: "interrupted" });
    callbacks.onStatus(
      "live",
      micMode === "ptt" ? "Interrupted — Hold Mic or Space to speak" : "Interrupted — Your turn!",
    );
    syncSpeechRecognition();
  }

  /**
   * Push-to-Talk press/release controls
   */
  function startPtt() {
    if (!connected || micMode !== "ptt" || muted) return;
    if (aiAudioPlaying || aiResponseInFlight) {
      interruptAi();
    }
    pttPressed = true;
    pttHasAudio = false;
    try {
      session?.send({ type: "input_audio_buffer.clear" });
    } catch {}
    callbacks.onStatus("user-speaking", "Recording… release when done");
    syncSpeechRecognition();
  }

  function endPtt() {
    if (!connected || micMode !== "ptt" || !pttPressed) return;
    pttPressed = false;
    userSpeakingNow = false;
    pauseSpeechRecognition();

    if (pttHasAudio) {
      pttHasAudio = false;
      aiResponseInFlight = true;
      callbacks.onGateChange({ aiBusy: true, reason: "thinking" });
      callbacks.onStatus("connecting", "AI is replying…");
      try {
        session?.send({ type: "input_audio_buffer.commit" });
        session?.send({ type: "response.create" });
      } catch {}
    } else {
      callbacks.onStatus("live", "Your turn — Hold Mic or Space to speak");
    }
  }

  function setMicMode(nextMode) {
    micMode = nextMode === "ptt" ? "ptt" : "auto";
    pttPressed = false;
    if (!connected || !session) return;

    // Live-update server turn_detection without dropping the call!
    try {
      session.send({
        type: "session.update",
        session: {
          type: "realtime",
          audio: {
            input: {
              turn_detection:
                micMode === "ptt"
                  ? null
                  : {
                      type: "server_vad",
                      threshold: 0.78,
                      prefix_padding_ms: 300,
                      silence_duration_ms: 800,
                      create_response: true,
                    },
            },
          },
        },
      });
    } catch {}

    if (!isAiBusy() && !muted) {
      callbacks.onStatus(
        "live",
        micMode === "ptt" ? "Hold Mic or Space to speak" : "Your turn — Mic is live!",
      );
    }
    syncSpeechRecognition();
  }

  async function start({ apiKey, model, voice, instructions, langHint, mode }) {
    if (!window.Pollinations || typeof window.Pollinations.connectRealtime !== "function") {
      throw new Error("Pollinations SDK failed to load.");
    }
    if (!apiKey) {
      throw new Error("Please sign in with Pollinations Pay first.");
    }

    await stop();
    if (mode) micMode = mode === "ptt" ? "ptt" : "auto";

    callbacks.onStatus("connecting", "Connecting mic & voice engine…");

    // 1. Capture microphone with AEC / NS / AGC
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: SAMPLE_RATE,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // 2. Setup 24 kHz AudioContext + <audio autoplay> sink for browser AEC reference
    audioCtx = new (window.AudioContext || window.webkitAudioContext)({
      sampleRate: SAMPLE_RATE,
    });
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    sinkDest = audioCtx.createMediaStreamDestination();
    speakerEl = document.getElementById("bolSpeaker");
    if (!speakerEl) {
      speakerEl = document.createElement("audio");
      speakerEl.id = "bolSpeaker";
      speakerEl.autoplay = true;
      speakerEl.playsInline = true;
      document.body.appendChild(speakerEl);
    }
    speakerEl.srcObject = sinkDest.stream;
    speakerEl.play().catch(() => {});

    // 3. Connect via @pollinations/sdk connectRealtime
    // Never pass input_audio_transcription (not supported on Pollinations Realtime)
    const isGeminiLive = model === "google/gemini-3.8-live";
    const sessionConfig = isGeminiLive
      ? {
          type: "realtime",
          instructions,
        }
      : {
          type: "realtime",
          instructions,
          audio: {
            input: {
              turn_detection:
                micMode === "ptt"
                  ? null
                  : {
                      type: "server_vad",
                      threshold: 0.78,
                      prefix_padding_ms: 300,
                      silence_duration_ms: 800,
                      create_response: true,
                    },
            },
            output: {
              voice: voice || "coral",
            },
          },
        };

    session = await window.Pollinations.connectRealtime({
      apiKey,
      model: model || window.BOL_CONFIG.DEFAULT_MODEL,
      session: sessionConfig,
    });

    connected = true;
    muted = false;
    aiResponseInFlight = true; // Gate mic during AI's opening greeting!
    aiAudioPlaying = false;
    echoGuardUntil = 0;

    callbacks.onGateChange({ aiBusy: true, reason: "opening" });
    callbacks.onStatus("speaking", "AI is starting… (mic gated)");

    // 4. Wire realtime events with monotonic response IDs (zero duplicate bubbles!)
    session.on("response.created", () => {
      activeResponseId += 1;
      activeResponseText = "";
      aiResponseInFlight = true;
      pauseSpeechRecognition();
      callbacks.onGateChange({ aiBusy: true, reason: "ai-speaking" });
    });

    session.on("response.output_audio_transcript.delta", (ev) => {
      const delta = ev?.delta || "";
      if (!delta) return;
      activeResponseText += delta;
      callbacks.onAiDelta(activeResponseId, delta, activeResponseText);
    });

    session.on("response.output_audio.delta", (ev) => {
      if (ev?.delta) {
        callbacks.onStatus("speaking", "AI speaking — mic auto-gated");
        schedulePcm16(ev.delta);
      }
    });

    session.on("response.done", () => {
      aiResponseInFlight = false;
      const doneId = activeResponseId;
      const doneText = activeResponseText.trim();
      activeResponseText = "";
      if (doneText) {
        callbacks.onAiDone(doneId, doneText);
      }
      if (!aiAudioPlaying) {
        scheduleEchoGateReopen();
      }
    });

    session.on("input_audio_buffer.speech_started", () => {
      if (canUploadMicAudio()) {
        callbacks.onStatus("user-speaking", "Hearing you…");
      }
    });

    session.on("error", (ev) => {
      const msg = ev?.error?.message || ev?.message || "Realtime session error";
      // Ignore harmless cancel errors when user taps Interrupt right as response ends
      if (/no active response|already.*cancel/i.test(msg)) return;
      callbacks.onError(msg);
    });

    session.on("closed", (ev) => {
      const wasConnected = connected;
      connected = false;
      cleanupAudio();
      if (wasConnected) {
        callbacks.onClose(ev?.reason || "Session ended");
      }
    });

    // 5. Stream 24 kHz PCM16 mic audio ONLY when echo gate allows it
    sourceNode = audioCtx.createMediaStreamSource(micStream);
    processorNode = audioCtx.createScriptProcessor(4096, 1, 1);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    processorNode.onaudioprocess = (event) => {
      if (!connected || !session) return;
      const input = event.inputBuffer.getChannelData(0);

      let sumSq = 0;
      for (let i = 0; i < input.length; i += 4) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length / 4));
      micLevel = muted ? 0 : Math.min(1, rms * 4.5);

      if (!canUploadMicAudio()) {
        userSpeakingNow = false;
        return;
      }

      userSpeakingNow = micMode === "ptt" ? pttPressed : rms > SPEECH_RMS_THRESHOLD;

      let pcmFloat = input;
      if (audioCtx.sampleRate !== SAMPLE_RATE) {
        pcmFloat = downsampleFloat32(input, audioCtx.sampleRate, SAMPLE_RATE);
      }

      try {
        const b64 = window.Pollinations.pcm16ToBase64(pcmFloat);
        session.send({ type: "input_audio_buffer.append", audio: b64 });
        if (micMode === "ptt") pttHasAudio = true;
      } catch {}
    };

    sourceNode.connect(processorNode);
    processorNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    // 6. Trigger an immediate lively opening from the AI
    try {
      session.send({ type: "response.create" });
    } catch {}

    // 7. Prepare progressive browser SpeechRecognition sidecar (stays paused until gate opens!)
    initSpeechRecognition(langHint);
  }

  function downsampleFloat32(buffer, inRate, outRate) {
    if (inRate === outRate) return buffer;
    const ratio = inRate / outRate;
    const newLen = Math.round(buffer.length / ratio);
    const out = new Float32Array(newLen);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < newLen) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
        accum += buffer[i];
        count++;
      }
      out[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return out;
  }

  function sendTextTurn(text) {
    if (!connected || !session || !text.trim()) return false;
    flushPlayback();
    aiResponseInFlight = true;
    pauseSpeechRecognition();
    callbacks.onGateChange({ aiBusy: true, reason: "thinking" });
    try {
      session.send({ type: "input_audio_buffer.clear" });
      session.send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: text.trim() }],
        },
      });
      session.send({ type: "response.create" });
      return true;
    } catch {
      aiResponseInFlight = false;
      return false;
    }
  }

  /**
   * Hardware-level mic mute toggle (disables MediaStreamTrack cleanly!)
   */
  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (micStream) {
      for (const track of micStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (muted) {
      micLevel = 0;
      userSpeakingNow = false;
      pttPressed = false;
      pauseSpeechRecognition();
      if (connected) callbacks.onStatus("muted", "Mic muted — tap Unmute to speak");
    } else if (connected && !isAiBusy()) {
      callbacks.onStatus(
        "live",
        micMode === "ptt" ? "Your turn — Hold Mic or Space to speak" : "Your turn — Mic is live!",
      );
      syncSpeechRecognition();
    }
    return muted;
  }

  function cleanupAudio() {
    recognitionWanted = false;
    pauseSpeechRecognition();
    if (echoReopenTimer) {
      clearTimeout(echoReopenTimer);
      echoReopenTimer = null;
    }
    flushPlayback();
    aiResponseInFlight = false;
    echoGuardUntil = 0;
    pttPressed = false;
    userSpeakingNow = false;

    if (processorNode) {
      try { processorNode.disconnect(); } catch {}
      processorNode = null;
    }
    if (sourceNode) {
      try { sourceNode.disconnect(); } catch {}
      sourceNode = null;
    }
    if (micStream) {
      for (const t of micStream.getTracks()) {
        try {
          t.enabled = false;
          t.stop();
        } catch {}
      }
      micStream = null;
    }
    if (speakerEl) {
      try {
        speakerEl.pause();
        speakerEl.srcObject = null;
      } catch {}
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch {}
      audioCtx = null;
    }
    sinkDest = null;
    micLevel = 0;
    aiLevel = 0;
  }

  async function stop() {
    connected = false;
    const activeSession = session;
    session = null;
    cleanupAudio();
    if (activeSession) {
      try {
        activeSession.close();
      } catch {}
    }
    callbacks.onGateChange({ aiBusy: false, reason: "stopped" });
    callbacks.onStatus("idle", "Mic off — tap Start Talking");
  }

  return {
    setCallbacks,
    start,
    stop,
    sendTextTurn,
    setMuted,
    setMicMode,
    startPtt,
    endPtt,
    interruptAi,
    getLevels,
    isConnected: () => connected,
    isMuted: () => muted,
    getMicMode: () => micMode,
    isAiBusy,
  };
})();
