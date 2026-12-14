/* ==========================================================================
   BOL! — Full-Duplex Realtime Voice Engine (@pollinations/sdk)
   24 kHz PCM16 over WebSocket + AEC Reference Sink + Instant Barge-In
   + Progressive Browser SpeechRecognition Sidecar for Live User Captions
   ========================================================================== */

window.BOL_VOICE = (() => {
  const SAMPLE_RATE = 24000;

  let session = null;
  let audioCtx = null;
  let micStream = null;
  let sourceNode = null;
  let processorNode = null;
  let sinkDest = null;
  let speakerEl = null;
  let playAt = 0;
  let activeNodes = [];
  let muted = false;
  let connected = false;
  let aiSpeaking = false;

  // Live audio levels for Canvas visualizer (0..1)
  let micLevel = 0;
  let aiLevel = 0;

  // Progressive browser SpeechRecognition sidecar (for live user captions & filler detection)
  let recognition = null;
  let recognitionActive = false;

  let callbacks = {
    onStatus: () => {},
    onAiDelta: () => {},
    onAiDone: () => {},
    onUserTranscript: () => {},
    onUserInterim: () => {},
    onBargeIn: () => {},
    onError: () => {},
    onClose: () => {},
  };

  function setCallbacks(cbs) {
    callbacks = { ...callbacks, ...cbs };
  }

  function getLevels() {
    // Gentle decay for smooth animation
    aiLevel *= aiSpeaking ? 0.92 : 0.8;
    return { mic: muted ? 0 : micLevel, ai: aiLevel, connected, aiSpeaking, muted };
  }

  function flushPlayback() {
    for (const node of activeNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {}
    }
    activeNodes = [];
    playAt = 0;
    aiSpeaking = false;
    aiLevel = 0;
  }

  function schedulePcm16(base64Audio) {
    if (!audioCtx || !sinkDest) return;
    const samples = window.Pollinations.base64ToPcm16(base64Audio);
    if (!samples || !samples.length) return;

    // Measure RMS amplitude for visualizer
    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 4) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length / 4));
    aiLevel = Math.min(1, rms * 3.6);
    aiSpeaking = true;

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
        aiSpeaking = false;
        aiLevel = 0;
        if (connected) callbacks.onStatus("live", "Listening — speak anytime");
      }
    };
    src.start(startAt);
  }

  function startSpeechRecognition(langHint) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;

    stopSpeechRecognition();
    try {
      recognition = new SR();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = langHint || "en-IN";
      recognitionActive = true;

      recognition.onresult = (event) => {
        if (muted) return;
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
        // Non-fatal: browser SpeechRecognition is purely a progressive caption sidecar
      };

      recognition.onend = () => {
        if (recognitionActive && connected) {
          try {
            recognition.start();
          } catch {}
        }
      };

      recognition.start();
    } catch {
      recognition = null;
      recognitionActive = false;
    }
  }

  function stopSpeechRecognition() {
    recognitionActive = false;
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.stop();
      } catch {}
      recognition = null;
    }
  }

  async function start({ apiKey, model, voice, instructions, langHint }) {
    if (!window.Pollinations || typeof window.Pollinations.connectRealtime !== "function") {
      throw new Error("Pollinations SDK failed to load.");
    }
    if (!apiKey) {
      throw new Error("Please sign in with Pollinations Pay first.");
    }

    await stop();
    callbacks.onStatus("connecting", "Connecting mic & Pollinations Realtime…");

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
    // IMPORTANT: Do NOT pass input_audio_transcription in session config because
    // Pollinations Realtime currently rejects it.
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
    callbacks.onStatus("live", "Live — start speaking!");

    // 4. Wire realtime events
    let currentAiText = "";

    session.on("response.created", () => {
      currentAiText = "";
    });

    session.on("response.output_audio_transcript.delta", (ev) => {
      const delta = ev?.delta || "";
      if (!delta) return;
      currentAiText += delta;
      callbacks.onAiDelta(delta, currentAiText);
    });

    session.on("response.output_audio.delta", (ev) => {
      if (ev?.delta) {
        callbacks.onStatus("speaking", "AI is talking (speak to interrupt)");
        schedulePcm16(ev.delta);
      }
    });

    session.on("response.done", () => {
      if (currentAiText.trim()) {
        callbacks.onAiDone(currentAiText.trim());
      }
      currentAiText = "";
    });

    session.on("input_audio_buffer.speech_started", () => {
      // Instant barge-in: cut AI audio immediately when user speaks
      if (activeNodes.length > 0) {
        flushPlayback();
        callbacks.onBargeIn();
      }
      callbacks.onStatus("live", "Hearing you…");
    });

    session.on("error", (ev) => {
      const msg = ev?.error?.message || ev?.message || "Realtime session error";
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

    // 5. Stream 24 kHz PCM16 mic audio into Pollinations Realtime
    sourceNode = audioCtx.createMediaStreamSource(micStream);
    processorNode = audioCtx.createScriptProcessor(4096, 1, 1);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    processorNode.onaudioprocess = (event) => {
      if (!connected || !session) return;
      const input = event.inputBuffer.getChannelData(0);

      // Compute mic amplitude for visualizer
      let sumSq = 0;
      for (let i = 0; i < input.length; i += 4) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length / 4));
      micLevel = muted ? 0 : Math.min(1, rms * 4.5);

      if (muted) return;

      // Downsample if browser ignored requested 24 kHz rate
      let pcmFloat = input;
      if (audioCtx.sampleRate !== SAMPLE_RATE) {
        pcmFloat = downsampleFloat32(input, audioCtx.sampleRate, SAMPLE_RATE);
      }

      try {
        const b64 = window.Pollinations.pcm16ToBase64(pcmFloat);
        session.send({ type: "input_audio_buffer.append", audio: b64 });
      } catch {}
    };

    sourceNode.connect(processorNode);
    processorNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    // 6. Trigger an immediate lively opening greeting from the AI
    try {
      session.send({ type: "response.create" });
    } catch {}

    // 7. Start optional browser SpeechRecognition sidecar for live user captions & filler spotting
    startSpeechRecognition(langHint);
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

  /**
   * Send a text turn or quick nudge (e.g., starter chip, Hint/Pass, or noisy-room fallback)
   */
  function sendTextTurn(text) {
    if (!connected || !session || !text.trim()) return false;
    flushPlayback();
    try {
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
      return false;
    }
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (muted) micLevel = 0;
    return muted;
  }

  function cleanupAudio() {
    stopSpeechRecognition();
    flushPlayback();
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
        try { t.stop(); } catch {}
      }
      micStream = null;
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
    callbacks.onStatus("idle", "Ready — tap Start Talking");
  }

  return {
    setCallbacks,
    start,
    stop,
    sendTextTurn,
    setMuted,
    getLevels,
    isConnected: () => connected,
    isMuted: () => muted,
  };
})();
