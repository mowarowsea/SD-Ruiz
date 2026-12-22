// うろ覚えの綴りから探す (narvous → nervous)。日本語話者が迷いやすい違い (母音・L と R・B と V・文字のダブり) を軽い間違いとして数える

const vowels = "aeiouy";
/** 音が近くて書き間違えやすい子音 */
const close = ["lr", "bv", "sczx", "ckqg", "fvh", "mn", "td", "gj"];

// 文字の組み合わせごとの重みは先に表にしておく (14 万件と比べるので)
const size = 128;
const swap = new Float32Array(size * size).fill(1);
for (let i = 0; i < size; i++) swap[i * size + i] = 0;
const setSwap = (group: string, cost: number) => {
  for (const a of group) for (const b of group) if (a !== b) swap[a.charCodeAt(0) * size + b.charCodeAt(0)] = cost;
};
for (const g of close) setSwap(g, 0.5);
setSwap(vowels, 0.35);
const single = new Float32Array(size).fill(0.9);
for (const c of `${vowels}h`) single[c.charCodeAt(0)] = 0.5;

/** 前から見て、その文字を足す・抜くときの重み (同じ文字の続きは軽い) */
function gaps(s: Uint8Array) {
  return Float32Array.from(s, (c, i) => (i && s[i - 1] === c ? 0.15 : single[c]));
}

const codes = (s: string) => Uint8Array.from(s, (c) => Math.min(c.charCodeAt(0), size - 1));

export interface FuzzyWord<T> {
  word: string;
  value: T;
  /** 使われている数。綴りの近さが同じくらいなら多いものを上にする */
  count: number;
}

export class FuzzyIndex<T> {
  private items: (FuzzyWord<T> & { codes: Uint8Array; gaps: Float32Array })[];
  private prev: Float32Array;
  private cur: Float32Array;

  constructor(words: FuzzyWord<T>[]) {
    this.items = words.map((w) => {
      const c = codes(w.word);
      return { ...w, codes: c, gaps: gaps(c) };
    });
    const longest = this.items.reduce((n, i) => Math.max(n, i.codes.length), 0) + 1;
    this.prev = new Float32Array(longest);
    this.cur = new Float32Array(longest);
  }

  /** 近い順。離れすぎたものは出さない */
  search(query: string, limit: number): FuzzyWord<T>[] {
    const q = codes(query);
    const qGaps = gaps(q);
    const max = Math.max(1, q.length * 0.3);
    const best = new Map<T, { item: FuzzyWord<T>; score: number }>();
    for (const item of this.items) {
      if (item.codes.length < q.length - 3) continue;
      const d = this.distance(q, qGaps, item.codes, item.gaps, max);
      if (d > max) continue;
      const score = d - Math.log10(item.count + 1) * 0.12;
      const known = best.get(item.value);
      if (!known || known.score > score) best.set(item.value, { item, score });
    }
    const sorted = [...best.values()].sort((a, b) => a.score - b.score);
    // よく合うものがあるのに、かけ離れたものまで並べない
    return sorted.filter((x) => x.score <= sorted[0].score + 0.9).slice(0, limit).map((x) => x.item);
  }

  /** 重み付きの編集距離。打っている途中でも出るよう、相手の後ろが余るのは軽く数える。max を超えると分かったら途中でやめる */
  private distance(q: Uint8Array, qGaps: Float32Array, t: Uint8Array, tGaps: Float32Array, max: number) {
    // 後ろが余るのは軽いので、打った長さより先はほとんど見なくてよい
    const n = Math.min(t.length, q.length + 6);
    let { prev, cur } = this;
    prev[0] = 0;
    for (let j = 1; j <= n; j++) prev[j] = prev[j - 1] + tGaps[j - 1];
    for (let i = 1; i <= q.length; i++) {
      const row = q[i - 1] * size;
      const gap = qGaps[i - 1];
      let low = (cur[0] = prev[0] + gap);
      for (let j = 1; j <= n; j++) {
        let v = prev[j - 1] + swap[row + t[j - 1]];
        const skip = prev[j] + gap;
        if (skip < v) v = skip;
        const add = cur[j - 1] + tGaps[j - 1];
        if (add < v) v = add;
        cur[j] = v;
        if (v < low) low = v;
      }
      if (low > max) return Infinity;
      [prev, cur] = [cur, prev];
    }
    let best = n === t.length ? prev[n] : Infinity;
    for (let j = Math.max(1, q.length - 1); j <= n; j++) if (j < t.length) best = Math.min(best, prev[j] + 0.3 + 0.06 * (t.length - j));
    return best;
  }
}
