import { describe, expect, it } from "vitest";
import type { CivitaiPost, OwnedModels } from "./api";
import { chunkBlocks, hashKey, lookupsFor, paidLabel, resolveLoras, shortCount, versionKey } from "./civitai";

const post = (p: Partial<CivitaiPost>): CivitaiPost => ({
  id: 1, url: "", width: 0, height: 0, nsfwLevel: 1, prompt: "", negative: "", steps: null, cfg: null, sampler: null, scheduler: null, seed: null, clipSkip: null,
  loraHashes: {}, loraVersions: [], extras: [], ...p,
});
const owned: OwnedModels = {
  known: true,
  checkpoints: [],
  loras: [
    { id: "ink_style-v1", alias: "ink", modelId: 10, versionId: 11 },
    { id: "eyes", alias: "eyes", modelId: 20, versionId: 21 },
  ],
};

describe("resolveLoras", () => {
  it("手元の名前のものはそのまま、区切りや大文字小文字の違いは手元の名前に直す", () => {
    const r = resolveLoras(post({ prompt: "a, <lora:eyes:0.5>, <lora:Ink Style v1:0.8>, b" }), owned, new Map());
    expect(r).toEqual({ prompt: "a, <lora:eyes:0.5>, <lora:ink_style-v1:0.8>, b", renamed: [{ from: "Ink Style v1", to: "ink_style-v1" }], missing: [] });
  });

  it("名前が違ってもハッシュで同じバージョンと分かれば直す", () => {
    const p = post({ prompt: "<lora:zzz:1>, a", loraHashes: { zzz: "ABCDEF12" } });
    expect(lookupsFor(p, owned)).toEqual({ hashes: ["ABCDEF12"], versions: [] });
    expect(resolveLoras(p, owned, new Map([[hashKey("ABCDEF12"), { modelId: 10, versionId: 11, name: "Ink" }]])).prompt).toBe("<lora:ink_style-v1:1>, a");
  });

  it("手元に無いものは外して、どれかを返す (同じものは 1 回だけ)", () => {
    const r = resolveLoras(post({ prompt: "a, <lora:x:1>, b, <lora:x:0.5>, <lora:y:1>" }), owned, new Map());
    expect(r.prompt).toBe("a, b");
    expect(r.missing).toEqual([{ name: "x", found: null }, { name: "y", found: null }]);
  });

  it("Civitai の上で使った LoRA は、手元にあれば足し、無ければ知らせる", () => {
    const p = post({ prompt: "a", loraVersions: [{ versionId: 21, weight: 0.3 }, { versionId: 99, weight: 1 }] });
    expect(lookupsFor(p, owned)).toEqual({ hashes: [], versions: [99] });
    const found = { modelId: 98, versionId: 99, name: "Fat v1" };
    expect(resolveLoras(p, owned, new Map([[versionKey(99), found]]))).toEqual({ prompt: "a, <lora:eyes:0.3>", renamed: [], missing: [{ name: "Fat v1", found }] });
  });
});

it("shortCount", () => {
  expect([999, 1449, 49803, 1664948].map(shortCount)).toEqual(["999", "1.4K", "50K", "1.7M"]);
});

it("paidLabel は期限を過ぎたら消える", () => {
  const end = new Date(2026, 11, 30, 20, 5);
  const p = { until: end.toISOString() };
  const at = (day: number, h: number) => new Date(2026, 11, day, h).getTime();
  expect(paidLabel(p, at(23, 9))).toBe("アーリーアクセス 12/30 まで");
  expect(paidLabel(p, at(23, 9), true)).toBe("アーリーアクセス 12/30 20:05 まで");
  expect(paidLabel(p, at(30, 9))).toBe("アーリーアクセス 今日 20:05 まで");
  expect(paidLabel(p, end.getTime() - 1)).not.toBeNull();
  expect(paidLabel(p, end.getTime())).toBeNull();
  expect(paidLabel({ until: null }, at(31, 0))).toBe("有料");
  expect(paidLabel(null, 0)).toBeNull();
});

describe("chunkBlocks", () => {
  const b = (kind: "h" | "p", n: number) => ({ kind, text: "x".repeat(n), depth: 0 });
  it("大きさを超える前と、半分を過ぎた見出しの前で切る。並びは変えない", () => {
    const blocks = [b("h", 5), b("p", 50), b("h", 5), b("p", 80), b("p", 300), b("p", 1)];
    const chunks = chunkBlocks(blocks, 100);
    expect(chunks.map((c) => c.length)).toEqual([2, 2, 1, 1]);
    expect(chunks.flat()).toEqual(blocks);
    expect(chunkBlocks([])).toEqual([]);
  });
});
