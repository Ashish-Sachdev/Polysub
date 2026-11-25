export function normWord(word) {
  return String(word)
    .normalize('NFKC')
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']/gu, '');
}

export function alignEnd(committed, hyp) {
  const a = committed.map(normWord);
  const b = hyp.map(normWord);
  if (a.length === 0) return 0;
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let j = 0; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 0; i <= a.length; i += 1) d[i][0] = i;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  let best = 0;
  for (let j = 1; j <= b.length; j += 1) {
    if (d[a.length][j] <= d[a.length][best]) best = j;
  }
  return best;
}

function wordsWithTimes(chunks, bufferStartSec, bufferSec) {
  const words = [];
  chunks.forEach((chunk, chunkIndex) => {
    const texts = chunk.text.split(/\s+/).filter(Boolean);
    const end = Math.min(chunk.timestamp?.[1] ?? bufferSec, bufferSec);
    const start = Math.min(chunk.timestamp?.[0] ?? 0, end);
    const n = texts.length;
    texts.forEach((text, i) => {
      words.push({
        text,
        start: bufferStartSec + start + ((end - start) * i) / n,
        end: bufferStartSec + start + ((end - start) * (i + 1)) / n,
        segment: chunkIndex
      });
    });
  });
  return words;
}

export class Streamer {
  constructor({
    lineMaxChars = 84,
    minLineWords = 3,
    idleCloseMs = 2000,
    trimSec = 10,
    forcedTrimSec = 15,
    hardCapSec = 20
  } = {}) {
    this.options = { lineMaxChars, minLineWords, idleCloseMs, trimSec, forcedTrimSec, hardCapSec };
    this.prevHyp = [];
    this.bufCommitted = [];
    this.line = { id: 0, words: [], lastCommitAt: 0 };
    this.nextId = 0;
    this.tentative = [];
    this.lastLive = null;
    this.lastCommittedEnd = null;
    this.overlap = [];
  }

  lineText(words) {
    return words.map((w) => w.text).join(' ');
  }

  closeLine(events) {
    if (this.line.words.length === 0) return;
    const words = this.line.words;
    events.push({
      type: 'caption',
      id: this.line.id,
      text: this.lineText(words),
      start: words[0].start,
      end: words[words.length - 1].end
    });
    this.nextId += 1;
    this.line = { id: this.nextId, words: [], lastCommitAt: this.line.lastCommitAt };
  }

  commitWords(words, nowMs, events) {
    for (const word of words) {
      const current = this.lineText(this.line.words);
      if (this.line.words.length > 0 && current.length + 1 + word.text.length > this.options.lineMaxChars) {
        this.closeLine(events);
      }
      this.line.words.push(word);
      this.line.lastCommitAt = nowMs;
      this.lastCommittedEnd = word.end;
      if (/[.?!…]$/.test(word.text) && this.line.words.length >= this.options.minLineWords) {
        this.closeLine(events);
      }
    }
  }

  pushLive(events) {
    const live = {
      type: 'live',
      lineId: this.line.id,
      committedText: this.lineText(this.line.words),
      tentative: this.lineText(this.tentative),
      committedEndSec: this.lastCommittedEnd
    };
    if (
      this.lastLive &&
      this.lastLive.lineId === live.lineId &&
      this.lastLive.committedText === live.committedText &&
      this.lastLive.tentative === live.tentative
    ) return;
    this.lastLive = live;
    events.push(live);
  }

  update({ chunks, bufferStartSec, bufferSec, nowMs, flush = false }) {
    const events = [];
    const hyp = wordsWithTimes(chunks, bufferStartSec, bufferSec);
    let p = alignEnd(this.bufCommitted.map((w) => w.text), hyp.map((w) => w.text));
    // After a forced trim the cut is approximate; skip words of the new buffer that were already committed.
    if (this.bufCommitted.length === 0 && this.overlap.length > 0) {
      for (let m = Math.min(this.overlap.length, hyp.length); m >= 2; m -= 1) {
        if (this.overlap.slice(-m).every((w, i) => w === normWord(hyp[i].text))) {
          p = m;
          break;
        }
      }
      this.overlap = [];
    }
    const q = alignEnd(this.bufCommitted.map((w) => w.text), this.prevHyp.map((w) => w.text));
    let k = 0;
    if (flush) k = hyp.length - p;
    else {
      while (
        p + k < hyp.length &&
        q + k < this.prevHyp.length &&
        normWord(hyp[p + k].text) === normWord(this.prevHyp[q + k].text)
      ) k += 1;
    }
    let committedEnd = p + k;
    // Hard cap: at the hard cap keep only the last two words tentative so the buffer can always be trimmed.
    if (!flush && bufferSec >= this.options.hardCapSec) committedEnd = Math.max(committedEnd, hyp.length - 2);
    this.commitWords(hyp.slice(p, committedEnd), nowMs, events);
    this.tentative = hyp.slice(committedEnd);
    this.bufCommitted = hyp.slice(0, committedEnd);
    this.prevHyp = hyp;
    let trimToSec = null;
    // Trim at the end of the last segment whose words are all committed, once the buffer passes the trim threshold.
    if (bufferSec >= this.options.trimSec) {
      let cut = -1;
      for (let s = 0; s < chunks.length; s += 1) {
        const lastIndex = hyp.reduce((last, w, i) => (w.segment === s ? i : last), -1);
        if (lastIndex >= 0 && lastIndex < committedEnd && chunks[s].timestamp?.[1] != null) cut = s;
      }
      if (cut >= 0) {
        // Whisper's segment end can overshoot into the next segment; never cut past where the next one starts.
        trimToSec = Math.min(chunks[cut].timestamp[1], chunks[cut + 1]?.timestamp?.[0] ?? Infinity);
        const dropped = hyp.filter((w) => w.segment <= cut).length;
        this.bufCommitted = this.bufCommitted.slice(dropped);
        this.prevHyp = this.prevHyp.slice(dropped);
      } else if (bufferSec >= this.options.forcedTrimSec && committedEnd > 0) {
        trimToSec = hyp[committedEnd - 1].end - bufferStartSec;
        this.overlap = hyp.slice(Math.max(0, committedEnd - 4), committedEnd).map((w) => normWord(w.text));
        this.bufCommitted = [];
        this.prevHyp = hyp.slice(committedEnd);
      }
    }
    if (flush) {
      this.closeLine(events);
      this.tentative = [];
      this.bufCommitted = [];
      this.prevHyp = [];
      this.overlap = [];
    }
    this.pushLive(events);
    return { events, trimToSec };
  }

  tick(nowMs, latencyMs = 0) {
    const events = [];
    if (
      this.line.words.length > 0 &&
      nowMs - this.line.lastCommitAt >= Math.max(this.options.idleCloseMs, 2 * latencyMs)
    ) {
      this.closeLine(events);
      this.pushLive(events);
    }
    return events;
  }

  reset() {
    const events = [];
    this.closeLine(events);
    this.tentative = [];
    this.bufCommitted = [];
    this.prevHyp = [];
    this.overlap = [];
    this.pushLive(events);
    return events;
  }
}
