import { afterEach, describe, expect, it, vi } from "vitest";
import { CivitaiBrowser, CivitaiUnavailable, toModel, toPost } from "./civitai.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const stub = (fn: (url: URL) => Response) => {
  const f = vi.fn(async (u: string) => fn(new URL(u)));
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

const img = { id: 9, type: "image", url: "https://x/original=true/9.jpeg", width: 832, height: 1216, nsfwLevel: "Mature", username: "someone" };

describe("toPost", () => {
  it("LoRA のハッシュ・Civitai の上で使った LoRA・仕上げの有無を読む", () => {
    const p = toPost({
      ...img,
      meta: {
        prompt: "1girl, <lora:foo:0.8>",
        hashes: { model: "aa", "lora:foo": "abcdef123456" },
        resources: [{ type: "lora", name: "bar", hash: "bbbbbbbbbb" }, { type: "model", name: "m", hash: "cc" }],
        civitaiResources: [{ type: "checkpoint", modelVersionId: 1 }, { type: "lora", weight: 0.3, modelVersionId: 5 }],
        "Hires upscale": 2,
        "ADetailer model": "face",
      },
    });
    expect(p).toMatchObject({ id: 9, by: "someone", nsfwLevel: 4, loraHashes: { foo: "abcdef123456", bar: "bbbbbbbbbb" }, loraVersions: [{ versionId: 5, weight: 0.3 }], extras: ["Hires fix", "ADetailer"] });
  });

  it("生成情報が無ければ noInfo、動画は出さない", () => {
    expect(toPost({ ...img, meta: null })).toMatchObject({ noInfo: true, loraHashes: {}, extras: [] });
    expect(toPost({ ...img, type: "video" })).toBeNull();
  });
});

describe("toModel", () => {
  it("表紙は動画より画像を優先し、R18 でないものも別に選ぶ", () => {
    const m = toModel({
      id: 1,
      name: "m",
      type: "Checkpoint",
      modelVersions: [{ id: 2, name: "v1", baseModel: "Illustrious", images: [{ url: "v", type: "video", nsfwLevel: 1 }, { url: "r", type: "image", nsfwLevel: 8 }, { url: "s", type: "image", nsfwLevel: 2 }] }],
    });
    expect(m.cover?.url).toBe("r");
    expect(m.safeCover?.url).toBe("s");
    expect(m.versions).toEqual([{ id: 2, name: "v1", base: "Illustrious", trainedWords: [], paid: null }]);
  });

  it("アーリーアクセスの期限と、ずっと有料のものを読む", () => {
    const paid = (paidAccess: unknown) => toModel({ id: 1, name: "m", type: "LORA", modelVersions: [{ id: 2, name: "v1", availability: "Public", paidAccess }] }).versions[0].paid;
    expect(paid({ permanent: false, endsAt: "2026-12-30T11:47:00.102Z" })).toEqual({ until: "2026-12-30T11:47:00.102Z" });
    expect(paid({ permanent: true, endsAt: null })).toEqual({ until: null });
    expect([null, undefined, {}, { permanent: false, endsAt: "?" }].map(paid)).toEqual([null, null, null, null]);
  });
});

describe("CivitaiBrowser", () => {
  it("LoRA は 3 種類とも探し、続きの目印をそのまま渡す。同じ一覧は聞き直さない", async () => {
    const f = stub(() => json({ items: [], metadata: { nextCursor: "1|2" } }));
    const b = new CivitaiBrowser();
    expect(await b.models({ type: "lora", base: "SDXL 1.0", q: "ink", cursor: "9|8" })).toEqual({ items: [], next: "1|2" });
    await b.models({ type: "lora", base: "SDXL 1.0", q: "ink", cursor: "9|8" });
    expect(f).toHaveBeenCalledTimes(1);
    const p = new URL(f.mock.calls[0][0]).searchParams;
    expect(p.getAll("types")).toEqual(["LORA", "LoCon", "DoRA"]);
    expect([p.get("baseModels"), p.get("query"), p.get("cursor")]).toEqual(["SDXL 1.0", "ink", "9|8"]);
  });

  it("失敗は覚えず、次は聞き直す", async () => {
    let status = 500;
    stub(() => json({ items: [] }, status));
    const b = new CivitaiBrowser();
    await expect(b.posts(1)).rejects.toBeInstanceOf(CivitaiUnavailable);
    status = 200;
    expect(await b.posts(1)).toEqual({ items: [], next: null });
  });

  it("find は Civitai に無ければ null", async () => {
    stub((u) => (u.pathname.includes("by-hash") ? json({}, 404) : json({ id: 5, modelId: 4, name: "v1", model: { name: "Foo" } })));
    const b = new CivitaiBrowser();
    expect(await b.find({ hash: "abcdef1234" })).toBeNull();
    expect(await b.find({ versionId: 5 })).toEqual({ modelId: 4, versionId: 5, name: "Foo v1" });
  });
});
