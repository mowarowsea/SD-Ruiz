import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "./testing/tmp.js";
import { needsTranslation, TranslateError, Translator } from "./translate.js";

const groq = (fn: (input: Record<string, string>) => unknown) => {
  const f = vi.fn(async (_url: string, init: RequestInit) => {
    const input = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(fn(input)) } }] }));
  });
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe("needsTranslation", () => {
  it("日本語・記号・URL だけのものは訳さない。中国語は訳す", () => {
    expect(["これは Illustrious 系のモデルです", "-----", "https://example.com/a", "1.0"].map(needsTranslation)).toEqual([false, false, false, false]);
    expect(["Use 8 steps", "不用复杂的提示词也能出好图"].map(needsTranslation)).toEqual([true, true]);
  });
});

describe("Translator", () => {
  it("要るものだけ訳し、順番を保つ。同じ文は聞き直さない", async () => {
    const f = groq((i) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, `訳:${v}`])));
    const t = new Translator({ apiKey: "k", model: "m" });
    expect(await t.translate(["Hello", "---", "World"])).toEqual(["訳:Hello", "---", "訳:World"]);
    expect(await t.translate(["World"])).toEqual(["訳:World"]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("訳はファイルに残し、起動し直しても聞き直さない", async () => {
    const tmp = tempDir();
    const file = join(tmp.dir, "cache", "t.json");
    const f = groq(() => ({ 0: "こんにちは" }));
    await new Translator({ apiKey: "k", model: "m" }, file).translate(["Hello"]);
    expect(await new Translator({ apiKey: "k", model: "m" }, file).translate(["Hello"])).toEqual(["こんにちは"]);
    expect(f).toHaveBeenCalledTimes(1);
    tmp.remove();
  });

  it("JSON が崩れて失敗したら 1 度だけやり直す", async () => {
    const ok = JSON.stringify({ choices: [{ message: { content: '{"0":"こんにちは"}' } }] });
    const f = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 400 })).mockResolvedValueOnce(new Response(ok));
    vi.stubGlobal("fetch", f);
    expect(await new Translator({ apiKey: "k", model: "m" }).translate(["Hello"])).toEqual(["こんにちは"]);
  });

  it("訳の抜けたものは原文のまま。全部抜けたら失敗にする", async () => {
    groq(() => ({ 0: "こんにちは" }));
    expect(await new Translator({ apiKey: "k", model: "m" }).translate(["Hello", "World"])).toEqual(["こんにちは", "World"]);
    groq(() => ({}));
    await expect(new Translator({ apiKey: "k", model: "m" }).translate(["Hello"])).rejects.toThrow(TranslateError);
  });

  it("無料枠の上限で長く待つことになるなら、待たずに理由を返す。その次は続けられる", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "600" } }));
    vi.stubGlobal("fetch", f);
    const t = new Translator({ apiKey: "k", model: "m" });
    await expect(t.translate(["Hello"])).rejects.toThrow("無料枠");
    expect(f).toHaveBeenCalledTimes(1);
    groq(() => ({ 0: "こんにちは" }));
    expect(await t.translate(["Hello"])).toEqual(["こんにちは"]);
  });

  it("キーが無ければ聞かない", async () => {
    const t = new Translator({ apiKey: null, model: "m" });
    expect(t.available).toBe(false);
    await expect(t.translate(["Hello"])).rejects.toThrow("キー");
  });
});
