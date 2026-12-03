const linesIn = (text) => String(text || "").trim().replace(/\s+/g, " ");
const cut = (text, limit) => linesIn(text).slice(0, limit);

export class PracticeSession {
  constructor(options) {
    Object.assign(this, options);
    this.estimates = { text: 7000, voice: 5000 };
    this.reset();
  }

  reset() {
    this.cancel();
    this.phase = "setup";
    this.notes = [];
    this.turns = [];
    this.seen = new Set();
    this.picks = [];
    this.round = 0;
    this.remaining = 0;
    this.floor = null;
    this.caption = null;
    this.feedback = null;
    this.notice = "";
    this.followed = false;
    this.paused = false;
  }

  recordPage(index) {
    if (this.phase === "presenting") this.seen.add(index);
  }

  start(index, roster, options, deck) {
    this.reset();
    this.phase = "presenting";
    this.context = { ...options };
    this.deck = deck;
    this.picks = roster.slice(0, 2);
    this.remaining = options.minutes * 60;
    this.deadline = performance.now() + this.remaining * 1000;
    this.seen.add(index);
  }

  tick() {
    if (this.phase === "presenting" && !this.paused) {
      this.remaining = Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000));
    }
    return this.remaining;
  }

  togglePause() {
    if (this.phase !== "presenting") return;
    if (this.paused) this.deadline = performance.now() + this.remaining * 1000;
    else this.tick();
    this.paused = !this.paused;
  }

  addNotes(value) {
    const text = cut(value, 1900);
    if (this.phase === "presenting" && text) {
      this.notes.push(text);
      if (this.notes.length > 18) this.notes.shift();
      return true;
    }
    return false;
  }

  invite() {
    this.caption = null;
    const participant = this.picks[this.round];
    if (participant) return this.begin("question", participant, "invite");
    const reviewer = this.picks.at(-1);
    if (reviewer) return this.begin("feedback", reviewer, "thinking");
    this.finishSession();
  }

  get language() { return this.context?.language || "id"; }

  snapshot(kind, who) {
    const material = this.context;
    const seen = Array.from(this.seen);
    const contents = (seen.length ? seen : this.deck.pages.map((_, index) => index)).map(index => cut(this.deck.pages[index]?.text, 1000));
    if (!contents.some(Boolean)) {
      contents.push(...this.deck.pages.map(page => cut(page.text, 370)));
    }
    return {
      kind,
      language: this.language,
      speechStyle: material.speechStyle,
      speaker: who?.profile?.id ?? who?.profile?.portrait,
      topic: cut(material.topic || this.deck.title, 120),
      summary: cut(material.summary, 1800),
      slides: cut(contents.filter(Boolean).join(" · "), 4200),
      presentation: cut(this.notes.join(" "), 3600),
      conversation: cut(this.turns.map(turn => (turn.line?.text || "") + "\n" + (turn.answer || "")).join("\n"), 3200),
      perspective: who?.profile?.label || ""
    };
  }

  waitStatus(includeVoice = false) {
    if (!this.waiting) return null;
    const { stage, kind, since } = this.waiting;
    const remaining = this.estimates[stage] - (performance.now() - since);
    const extra = stage === "text" && includeVoice ? this.estimates.voice : 0;
    return { stage, kind, seconds: Math.max(0, Math.ceil((remaining + extra) / 1000)) };
  }

  observe(stage, since) {
    this.estimates[stage] = .7 * this.estimates[stage] + .3 * (performance.now() - since);
  }

  async request(kind, who, signal) {
    const language = this.language;
    const since = performance.now();
    this.waiting = { stage: "text", kind, since };
    try {
      const response = await fetch("/api/turn", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.snapshot(kind, who)),
        signal: AbortSignal.any([signal, AbortSignal.timeout(18000)])
      });
      const result = await response.json();
      if (signal.aborted) return null;
      if (response.ok && typeof result.text === "string" && result.text.trim()) {
        this.observe("text", since);
        const line = { text: cut(result.text, 600), profile: who.profile, language, speech: result.speech };
        const audio = this.prepare?.(line, signal);
        this.waiting = null;
        const voiceReady = audio && this.trackAudio(audio, kind, signal);
        this.report();
        return { line, voiceReady };
      }
      this.notice = ["rate", "budget", "timeout"].includes(result.error) ? result.error :
        response.status === 429 ? "rate" : "provider";
    } catch (error) {
      if (signal.aborted) return null;
      this.notice = error.name === "TimeoutError" ? "timeout" : "provider";
    }
    this.waiting = null;
    this.phase = "retry";
    this.report();
    return null;
  }

  async trackAudio(audio, kind, signal) {
    const since = performance.now();
    this.waiting = { stage: "voice", kind, since };
    const ready = await Promise.resolve(audio).catch(() => false);
    if (signal.aborted) return false;
    if (ready) this.observe("voice", since);
    this.waiting = null;
    this.report();
    return ready;
  }

  cancel() {
    this.controller?.abort();
    this.pending = null;
    this.waiting = null;
    this.readyLine = null;
    this.serial = (this.serial || 0) + 1;
  }

  begin(kind, who, phase) {
    this.cancel();
    this.floor = who;
    this.floorKind = kind;
    this.notice = "";
    this.phase = phase;
    this.controller = new AbortController();
    this.pending = this.request(kind, who, this.controller.signal);
    this.report();
    if (phase === "thinking") return this.complete();
  }

  reveal() {
    if (this.phase !== "invite") return;
    this.phase = "thinking";
    this.report();
    return this.complete();
  }

  retry() {
    if (this.phase === "retry") return this.begin(this.floorKind, this.floor, "thinking");
  }

  async complete() {
    const id = this.serial;
    const result = await this.pending;
    if (!result || this.serial !== id || this.phase !== "thinking") return;
    this.readyLine = result.line;
    if (result.voiceReady && this.syncVoice?.()) {
      this.report();
      await result.voiceReady;
    }
    if (this.serial === id) this.showText();
  }

  showText() {
    if (this.phase !== "thinking" || !this.readyLine) return;
    const line = this.readyLine;
    this.readyLine = null;
    if (this.floorKind === "feedback") return this.finishSession(line);
    this.caption = { ...line, seat: this.floor.seat };
    this.turns.push({ line, seat: this.floor.seat, answer: "", kind: this.floorKind });
    this.phase = "answer";
    this.report();
    this.play(this.caption);
  }

  answer(value, skipped = false) {
    if (this.phase !== "answer") return;
    const answer = cut(value, 1900);
    if (!answer && !skipped) return;
    this.turns.at(-1).answer = answer;
    this.stop();
    if (!skipped && this.round === 0 && !this.followed && answer.split(/\s+/).length >= 6) {
      this.followed = true;
      this.caption = null;
      return this.begin("followup", this.floor, "invite");
    }
    this.round++;
    this.invite();
  }

  finishSession(line = null) {
    const participant = this.floor;
    if (!line) this.cancel();
    this.floor = null;
    this.caption = null;
    this.phase = "done";
    this.notice = "";
    this.feedback = line;
    this.report();
    this.finish();
    if (line) this.play({ ...line, seat: participant?.seat });
  }
}
