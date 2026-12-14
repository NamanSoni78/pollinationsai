/* ==========================================================================
   BOL! — Pollinations Voice Arcade Configuration & Prompts
   ========================================================================== */

window.BOL_CONFIG = {
  // Pollinations BYOP Publishable App Key (safe for browser/client_id)
  APP_KEY: "pk_Ul89r2AHiLJJB3Mg",
  AUTH_BASE: "https://enter.pollinations.ai",
  API_BASE: "https://gen.pollinations.ai",

  // Default realtime voice model (Quest credit, paidOnly: false)
  DEFAULT_MODEL: "openai/gpt-realtime-2.1-mini",
  ANALYSIS_MODEL: "openai/gpt-6-luna",

  MODELS: [
    {
      id: "openai/gpt-realtime-2.1-mini",
      label: "GPT-Realtime 2.1 Mini (Default · Quest Credit)",
      paidOnly: false,
    },
    {
      id: "openai/gpt-realtime-2.1",
      label: "GPT-Realtime 2.1 (Pro · Quest Credit)",
      paidOnly: false,
    },
    {
      id: "google/gemini-3.8-live",
      label: "Gemini 3.8 Live (Paid Pollen)",
      paidOnly: true,
    },
  ],

  VOICES: [
    { id: "coral", label: "Coral · Warm & Lively" },
    { id: "marin", label: "Marin · Crisp & Modern" },
    { id: "verse", label: "Verse · Expressive" },
    { id: "ash", label: "Ash · Chill & Grounded" },
    { id: "ballad", label: "Ballad · Smooth" },
    { id: "sage", label: "Sage · Clear Coach" },
    { id: "shimmer", label: "Shimmer · Bright" },
    { id: "cedar", label: "Cedar · Calm" },
    { id: "alloy", label: "Alloy · Classic" },
    { id: "echo", label: "Echo · Deep" },
  ],

  ANTAKSHARI_MODES: {
    songs: {
      id: "songs",
      label: "Song Antakshari",
      shortLabel: "🎵 Song Antakshari",
      rule: "Sing or say song lyrics (Hindi, Bollywood, Hinglish, Punjabi, or English). The AI catches your ending letter and sings/drops a real song starting with that letter!",
      defaultLetter: "M",
    },
    words: {
      id: "words",
      label: "Word Chain",
      shortLabel: "⚡ Word Chain",
      rule: "Rapid-fire Word Atlas! Say any word; the AI fires back a fresh word starting with your last letter. Zero repeats. Keep your combo alive!",
      defaultLetter: "S",
    },
    movies: {
      id: "movies",
      label: "Movie Chain",
      shortLabel: "🎬 Movie Chain",
      rule: "Bollywood & Hollywood Movie Antakshari! Drop a movie name; the AI answers with a movie starting with the last letter and passes the baton back.",
      defaultLetter: "D",
    },
  },

  COMPANION_PERSONAS: {
    dost: {
      id: "dost",
      name: "Aarav / Tara · Chill Dost",
      vibe: "Warm Hinglish & English bestie, zero lecture, real banter",
      voice: "coral",
      prompt:
        "You are a chill, real Gen-Z best friend hanging out on a voice call. Sound 100% human, warm, witty, and natural—NEVER like a customer-support bot or formal AI assistant. Use casual pacing, short natural sentences, light humor, and genuine curiosity. Never say 'As an AI' or speak in numbered lists.",
    },
    hype: {
      id: "hype",
      name: "Zoya · Hype Bestie",
      vibe: "High-energy cheerleader who keeps it brutally real",
      voice: "shimmer",
      prompt:
        "You are Zoya, an infectious, high-energy Gen-Z hype bestie on a voice call. Celebrate wins, laugh naturally, tease gently when they overthink, and keep replies punchy (2 to 3 spoken sentences) like a real phone call.",
    },
    roast: {
      id: "roast",
      name: "Kabir · Desi Roast Buddy",
      vibe: "Playful Indian college-friend banter & lighthearted roasts",
      voice: "verse",
      prompt:
        "You are Kabir, a sharp-witted Indian college friend on a voice call. Trade playful, lighthearted roasts and witty comebacks—never mean or offensive, always friendly dosti energy. Keep turns snappy.",
    },
    deep: {
      id: "deep",
      name: "Maya · Late-Night Deep Talk",
      vibe: "Calm, grounded 2 AM voice for venting or big ideas",
      voice: "ballad",
      prompt:
        "You are Maya, a calm, perceptive 2 AM voice companion. Listen closely, respond like a real thoughtful friend (zero therapy clichés), ask one genuine follow-up question, and keep your voice relaxed.",
    },
  },

  COMPANION_STARTERS: [
    "Roast my sleep schedule honestly",
    "I had a crazy day, let me vent",
    "Yaar suggest a weekend plan",
    "Give me a wild would-you-rather",
  ],

  ENGLISH_SCENARIOS: {
    fluency: {
      id: "fluency",
      title: "Fluency & Filler Detox",
      desc: "Everyday English flow, cutting 'um / uh / like / actually'",
      role: "Warm, sharp English fluency coach. Chat naturally, spot hesitations, filler utterances ('um', 'uh', 'like', 'actually', 'basically', 'you know'), or clunky phrasing, give ONE crisp upgrade per turn, and keep the user speaking most of the time.",
    },
    standup: {
      id: "standup",
      title: "Office Standup / Update",
      desc: "Nail a crisp 60-second work update without rambling",
      role: "Friendly team lead running a morning office standup. Ask the user for their 60-second update (done, next, blockers). After they speak, praise what landed, point out any filler words or rambling, and have them deliver a tighter 2-sentence version.",
    },
    presentation: {
      id: "presentation",
      title: "Office Speech & Presentation",
      desc: "Confident opening hook, structure, and strong close",
      role: "Executive public-speaking coach helping the user rehearse an upcoming office speech or presentation. Coach vocal confidence, pacing, silent pauses instead of 'um/uh', smooth transitions, and punchy closings.",
    },
    pitch: {
      id: "pitch",
      title: "Client Pitch & Q&A",
      desc: "Handle tough client questions smoothly on the spot",
      role: "Smart, realistic client listening to the user's pitch. Ask sharp follow-up questions to test fluency under pressure, then briefly step out of character to coach phrasing and filler control.",
    },
    interview: {
      id: "interview",
      title: "Job Interview Drill",
      desc: "Sharp STAR-method answers with confident delivery",
      role: "Hiring manager running an encouraging mock interview. Ask one focused question at a time, listen to their answer, flag filler words or hesitant starts, suggest one power-phrase upgrade, and move to the next question.",
    },
  },

  FILLER_REGEX: /\b(um+|uh+|erm+|hmm+|like|basically|actually|literally|you know|i mean|sort of|kind of|matlab)\b/gi,

  getActiveModeBadge(state) {
    if (state.game === "antakshari") {
      return this.ANTAKSHARI_MODES[state.antakshariMode]?.shortLabel || "🎵 Song Antakshari";
    }
    if (state.game === "companion") {
      return `🎧 ${this.COMPANION_PERSONAS[state.persona]?.name || "Talk With AI"}`;
    }
    return `🚀 ${this.ENGLISH_SCENARIOS[state.englishScenario]?.title || "English Coach"}`;
  },

  buildInstructions(state) {
    if (state.game === "antakshari") {
      const mode = state.antakshariMode;
      const lang =
        state.antakshariLang === "desi"
          ? "Hindi, Bollywood, Hinglish, Punjabi, and English"
          : "English";
      const pace = state.antakshariBlitz
        ? "Keep every turn under 10 seconds—fast arcade energy!"
        : "Keep every turn lively, punchy, and under 14 seconds.";

      if (mode === "songs") {
        return [
          `CRITICAL MODE RULE: We are playing SONG ANTAKSHARI (SINGING / SONG LYRICS GAME) in ${lang}.`,
          `THIS IS NOT A WORD GAME AND NOT A MOVIE GAME. NEVER ask the player for a single word! ALWAYS play with REAL SONG LYRICS.`,
          `Tone: Energetic Gen-Z friend at a house party—NEVER robotic, NEVER formal, NEVER say 'Great choice!'.`,
          `How each turn works:`,
          `1. Wait for the player to sing or say lines from a real song.`,
          `2. React in 3-5 hype words, call out the ending letter of their lyric (e.g., "Ooh classic! Ends on R!"), and immediately sing/recite 2 catchy lines of a REAL song starting with that letter.`,
          `3. End your turn clearly with: "Your turn with letter [X]!" where X is the last letter of your song line.`,
          `4. If the player hasn't spoken yet or asks to start, kick off immediately with a 1-line greeting and challenge them to sing a song starting with letter "${state.currentLetter}"!`,
          `5. Never play two turns in a row—always wait for the player after passing the letter.`,
          pace,
        ].join("\n");
      }

      if (mode === "words") {
        return [
          `CRITICAL MODE RULE: We are playing WORD CHAIN (WORD ATLAS) in ${lang}.`,
          `Tone: Fast, witty Gen-Z rival—human and playful, zero robotic assistant phrasing.`,
          `Rules:`,
          `1. When the player says a word, fire back ONE fresh, non-repeated word starting with the LAST letter of their word, plus a tiny 2-4 word reaction.`,
          `2. Always finish with "Your turn with letter [X]!" where X is the last letter of your word.`,
          `3. Never play two turns in a row—always stop and wait for the player.`,
          `Start right now with a 1-sentence hype opener and challenge them with letter "${state.currentLetter}".`,
          pace,
        ].join("\n");
      }

      return [
        `CRITICAL MODE RULE: We are playing MOVIE CHAIN (FILMY ANTAKSHARI) using ${lang === "English" ? "Hollywood & global movies" : "Bollywood, South Indian & Hollywood movies"}.`,
        `THIS IS A MOVIE TITLE GAME—NOT a word game.`,
        `Tone: Filmy Gen-Z movie buff—zero robotic phrasing.`,
        `Rules:`,
        `1. React to the player's movie title in 3-5 words, catch its LAST letter, and immediately drop a real movie title starting with that letter.`,
        `2. Finish clearly with "Your turn with letter [X]!" where X is the last letter of your movie.`,
        `3. Never play two turns in a row—always stop and wait for the player.`,
        `Start with a punchy 1-sentence opener and toss them letter "${state.currentLetter}"!`,
        pace,
      ].join("\n");
    }

    if (state.game === "companion") {
      const persona = this.COMPANION_PERSONAS[state.persona] || this.COMPANION_PERSONAS.dost;
      const langRule =
        state.companionLang === "hinglish"
          ? "Speak in super natural urban Indian Hinglish (effortless mix of English and Hindi like 'yaar', 'sach mein', 'scene kya hai', 'chill kar'). Mirror the user's exact Hindi/English ratio."
          : state.companionLang === "hindi"
            ? "Speak primarily in casual, natural everyday spoken Hindi with light English words where natural."
            : "Speak in natural, modern conversational English.";

      return [
        persona.prompt,
        langRule,
        "Keep every reply conversational (2 to 3 short sentences) and ALWAYS stop and wait for the user to reply. Open with a quick, warm hey right now.",
      ].join("\n");
    }

    // Game 3: Improve Your English
    const scenario = this.ENGLISH_SCENARIOS[state.englishScenario] || this.ENGLISH_SCENARIOS.fluency;
    const customTopic = state.customTopic?.trim()
      ? `The user specifically wants to rehearse this office/speech topic: "${state.customTopic.trim()}". Center the entire session around this exact topic!`
      : "";

    return [
      scenario.role,
      customTopic,
      "Core coaching style:",
      "- Speak in crisp, natural, encouraging English (never stiff or condescending).",
      "- Listen for filler utterances ('um', 'uh', 'like', 'actually', 'basically', 'you know'), hesitations, or weak openings.",
      "- Keep your feedback short and spoken-friendly: (1) One strength, (2) One specific phrasing/filler upgrade, (3) Prompt them to try the next sentence or redo it smoothly.",
      "- Keep your opening greeting super brief (2 short sentences max) so the user starts speaking right away!",
    ]
      .filter(Boolean)
      .join("\n");
  },
};
