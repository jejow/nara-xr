import { pickQuestionFocus, turnDeadline } from "./api.js";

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
    this.picks = roster.slice(0, 2);
    this.remaining = options.minutes * 60;
    this.deadline = performance.now() + this.remaining * 1000;
    this.recordPage(index);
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
      this.notes.push({ slide: this.activePage + 1, text });
      return true;
    }
    return false;
  }

  invite() {
    this.caption = null;
    const participant = this.picks[this.round];
    if (participant) {
      this.questionPlans[this.round] ??= {
        questionFocus: pickQuestionFocus(this.questionPlans.map(plan => plan.questionFocus)),
        questionAnchorSlide: pickQuestionSlide(this.notes, this.seen, this.deck.pages,
          this.questionPlans.map(plan => plan.questionAnchorSlide))
      };
      return this.begin("question", participant, "invite");
    }
    const reviewer = this.picks.at(-1);
    if (reviewer) return this.begin("feedback", reviewer, "thinking");
    this.finishSession();
  }

  get language() { return this.context?.language || "id"; }

  snapshot(kind, who) {
    const material = this.context;
    const final = kind === "feedback";
    const order = new Set([this.activePage, ...Array.from(this.seen).reverse(), ...this.deck.pages.keys()]);
    const slideRows = Array.from(order, index => ({
      slide: index + 1, shown: this.seen.has(index), text: linesIn(this.deck.pages[index]?.text)
    })).filter(row => row.text);
    const notes = final ? sampleNotes(this.notes) : this.notes.slice(-12);
    const questions = this.turns.map(turn => cut(turn.line?.text, 600));
    const answerBudget = (final ? 5000 : 3200) - questions.reduce((total, question) => total + question.length, 0);
    const answered = this.turns.filter(turn => turn.answer).length;
    const perAnswer = Math.min(1900, Math.floor(answerBudget / Math.max(1, answered)));
    return {
      kind,
      language: this.language,
      questionModel: material.questionModel,
      speechStyle: material.speechStyle,
      ...(kind === "question" && this.questionPlans[this.round]),
      speaker: who?.profile?.id ?? who?.profile?.portrait,
      topic: cut(material.topic || this.deck.title, 120),
      summary: cut(material.summary, 1800),
      currentSlide: this.activePage + 1,
      slides: excerpts(slideRows, final ? 5400 : 4200, 1100, 930),
      presentation: excerpts(notes.slice().reverse(), final ? 5000 : 3600, 1900, final ? 1900 : 1200).reverse(),
      conversation: this.turns.map((turn, index) => ({
        question: questions[index], answer: cut(turn.answer, perAnswer) || null
      })),
      perspective: who?.profile?.label || ""
    };
  }

  waitStatus(includeVoice = false) {
    if (!this.waiting) return null;
    const { stage, kind, since } = this.waiting;
    const estimate = stage === "text" && kind === "feedback" ? this.estimates.feedback : this.estimates[stage];
    const remaining = estimate - (performance.now() - since);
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
        signal: AbortSignal.any([signal, AbortSignal.timeout(turnDeadline(kind) + 2500)])
      });
      const result = await response.json();
      if (signal.aborted) return null;
      if (response.ok && typeof result.text === "string" && result.text.trim()) {
        this.observe(kind === "feedback" ? "feedback" : "text", since);
        const line = { text: cut(result.text, 600), profile: who.profile, language, speech: result.speech,
          ...(kind === "feedback" && { review: result.review }) };
        const audio = this.prepare?.(line, signal);
        this.waiting = null;
        const voiceReady = audio && this.trackAudio(audio, kind, signal);
        this.report();
        return { line, voiceReady };
      }
      this.notice = ["rate", "budget", "timeout", "review"].includes(result.error) ? result.error :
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
