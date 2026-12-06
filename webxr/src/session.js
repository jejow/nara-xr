import { pickQuestionFocus, questionModels, rehearsalConversation, turnDeadline } from "./api.js";

const linesIn = (text) => String(text || "").trim().replace(/\s+/g, " ");
const cut = (text, limit) => linesIn(text).slice(0, limit);

function excerpts(rows, budget, lead, perRow) {
  let remaining = budget;
  return rows.map((row, index) => {
    const allowance = index === 0 ? lead : Math.min(perRow, Math.floor(remaining / (rows.length - index)));
    const text = cut(row.text, Math.min(allowance, remaining));
    remaining -= text.length;
    return { ...row, text };
  }).filter(row => row.text);
}

function sampleNotes(notes) {
  if (notes.length <= 24) return notes;
  const step = (notes.length - 1) / 23;
  return Array.from({ length: 24 }, (_, index) => notes[Math.round(index * step)]);
}

function pickQuestionSlide(notes, shown, pages, used) {
  const explained = Array.from(new Set(notes.map(note => note.slide))).filter(slide => !used.includes(slide));
  const candidates = explained.length ? explained : Array.from(shown, index => index + 1)
    .filter(slide => !used.includes(slide) && linesIn(pages[slide - 1]?.text));
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export class PracticeSession {
  constructor(options) {
    Object.assign(this, options);
    this.now ??= () => performance.now();
    this.estimates = { text: 7000, feedback: 22000, voice: 20000 };
    this.reset();
  }

  reset() {
    this.cancel();
    this.phase = "setup";
    this.notes = [];
    this.turns = [];
    this.seen = new Set();
    this.activePage = 0;
    this.picks = [];
    this.questionPlans = [];
    this.duration = 0;
    this.remaining = 0;
    this.floor = null;
    this.floorKind = null;
    this.caption = null;
    this.feedback = null;
    this.notice = "";
    this.paused = false;
  }

  recordPage(index) {
    if (this.phase === "presenting") {
      this.activePage = index;
      this.seen.add(index);
    }
  }

  start(index, roster, options, deck) {
    this.reset();
    this.phase = "presenting";
    this.context = { ...options };
    this.deck = deck;
    this.picks = roster.slice();
    this.duration = options.minutes * 60;
    this.remaining = this.duration;
    this.deadline = this.now() + this.duration * 1000;
    this.recordPage(index);
  }

  get discussing() {
    return this.floorKind === "question" && ["invite", "thinking", "answer", "retry"].includes(this.phase);
  }

  get clockRunning() {
    return (this.phase === "presenting" && !this.paused) || this.discussing;
  }

  updateRemaining() {
    if (this.clockRunning) this.remaining = Math.max(0, Math.ceil((this.deadline - this.now()) / 1000));
  }

  tick() {
    this.updateRemaining();
    if (this.discussing && this.remaining === 0 && this.phase !== "answer") this.review();
    return this.remaining;
  }

  togglePause() {
    if (this.phase !== "presenting") return;
    const now = this.now();
    if (this.paused) this.deadline += now - this.pausedAt;
    else {
      this.updateRemaining();
      this.pausedAt = now;
    }
    this.paused = !this.paused;
  }

  addNotes(value, slide = this.activePage) {
    const text = cut(value, 1900);
    if (this.phase === "presenting" && text) {
      this.notes.push({ slide: slide + 1, text });
      return true;
    }
    return false;
  }

  get questionPreparationSeconds() {
    const voice = this.syncVoice?.() ? this.estimates.voice : 0;
    return Math.ceil((this.estimates.text + voice) / 1000);
  }

  canAsk() {
    return this.remaining >= Math.max(13, this.questionPreparationSeconds + 9);
  }

  invite() {
    if (this.phase === "presenting" && this.paused) this.togglePause();
    this.updateRemaining();
    const participant = this.picks[this.questionPlans.length];
    if (!participant || !this.canAsk()) return this.review();
    this.stop();
    this.caption = null;
    this.questionPlans.push({
      questionFocus: pickQuestionFocus(this.questionPlans.map(plan => plan.questionFocus)),
      questionAnchorSlide: pickQuestionSlide(this.notes, this.seen, this.deck.pages,
        this.questionPlans.map(plan => plan.questionAnchorSlide))
    });
    return this.begin("question", participant, "invite");
  }

  review(answer = "") {
    if (this.phase === "answer" && answer) this.turns.at(-1).answer = cut(answer, 1900);
    this.updateRemaining();
    this.stop();
    this.caption = null;
    this.paused = false;
    const reviewer = this.floor || this.picks[0];
    if (reviewer) return this.begin("feedback", reviewer, "thinking");
    this.finishSession();
  }

  get language() { return this.context?.language || "id"; }

  snapshot(kind, who) {
    const material = this.context;
    const final = kind === "feedback";
    const plan = kind === "question" && this.questionPlans.at(-1);
    const anchor = plan?.questionAnchorSlide;
    const shown = [this.activePage, ...Array.from(this.seen).reverse()];
    const order = new Set(anchor ? [anchor - 1, ...shown] : shown);
    if (final) for (const page of this.deck.pages.keys()) order.add(page);
    const slideRows = Array.from(order, index => ({
      slide: index + 1, shown: this.seen.has(index), text: linesIn(this.deck.pages[index]?.text)
    })).filter(row => row.text);
    const notes = final ? sampleNotes(this.notes) : this.notes.slice(-12);
    const anchorNote = anchor && this.notes.findLast(note => note.slide === anchor);
    if (anchorNote && !notes.includes(anchorNote)) {
      if (notes.length === 12) notes.shift();
      notes.unshift(anchorNote);
    }
    return {
      kind,
      language: this.language,
      questionModel: material.questionModel,
      speechStyle: material.speechStyle,
      ...plan,
      ...(!final && { remainingSeconds: this.remaining,
        questionTime: this.remaining < this.questionPreparationSeconds + 26 ? "short" : "standard" }),
      speaker: who?.profile?.id ?? who?.profile?.portrait,
      topic: cut(material.topic || this.deck.title, 120),
      summary: cut(material.summary, 1800),
      currentSlide: this.activePage + 1,
      slides: excerpts(slideRows, final ? 5400 : 4200, 1100, 930),
      presentation: excerpts(notes.slice().reverse(), final ? 5000 : 3600, 1900, final ? 1900 : 1200).reverse(),
      conversation: rehearsalConversation(this.turns.map(turn => ({ question: turn.line.text, answer: turn.answer })), final),
      perspective: who?.profile?.label || ""
    };
  }

  waitStatus(includeVoice = false) {
    if (!this.waiting) return null;
    const { stage, kind, since } = this.waiting;
    const estimate = stage === "text" && kind === "feedback" ? this.estimates.feedback : this.estimates[stage];
    const remaining = estimate - (this.now() - since);
    const extra = stage === "text" && includeVoice ? this.estimates.voice : 0;
    return { stage, kind, seconds: Math.max(0, Math.ceil((remaining + extra) / 1000)) };
  }

  observe(stage, since) {
    this.estimates[stage] = .7 * this.estimates[stage] + .3 * (this.now() - since);
  }

  async request(kind, who, signal) {
    const language = this.language;
    const since = this.now();
    this.waiting = { stage: "text", kind, since };
    try {
      const response = await fetch("/api/turn", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.snapshot(kind, who)),
        signal: AbortSignal.any([signal, AbortSignal.timeout(turnDeadline(kind) + 2500)])
      });
      const result = await response.json();
      if (signal.aborted) return null;
      if (response.ok && typeof result.text === "string" && result.text.trim()) {
        this.observe(kind === "feedback" ? "feedback" : "text", since);
        const fallbackModel = questionModels.find(model => model.id === result.fallbackModel)?.label;
        const line = { text: cut(result.text, 600), profile: who.profile, language, speech: result.speech,
          ...(fallbackModel && { fallbackModel }),
          ...(kind === "feedback" && { review: result.review }) };
        const audio = this.prepare?.(line, signal);
        this.waiting = null;
        const voiceReady = audio && this.trackAudio(audio, kind, signal);
        this.report();
        return { line, voiceReady };
      }
      const notice = result.error === "credits" ? "aiCredits" : result.error;
      this.notice = ["rate", "budget", "timeout", "review", "auth", "aiCredits", "model", "empty", "providerRequest"].includes(notice) ? notice :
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
    const since = this.now();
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
    this.updateRemaining();
    if (!this.remaining) return this.review();
    this.phase = "thinking";
    this.report();
    return this.complete();
  }

  retry() {
    if (this.phase !== "retry") return;
    this.updateRemaining();
    if (this.discussing && !this.canAsk()) return this.review();
    return this.begin(this.floorKind, this.floor, "thinking");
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
    this.updateRemaining();
    if (!this.remaining) return this.review();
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
    return this.invite();
  }

  finishSession(line = null) {
    const participant = this.floor;
    if (!line) this.cancel();
    this.floor = null;
    this.caption = null;
    this.phase = "done";
    this.notice = "";
    this.feedback = line && { ...line, seat: participant?.seat };
    this.report();
    this.finish();
    if (this.feedback) this.play(this.feedback);
  }
}
