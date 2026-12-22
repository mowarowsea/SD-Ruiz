import { describe, expect, it } from "vitest";
import { createLayers } from "./layers";

/** 履歴のまね。go はブラウザと同じく後から popstate を出す */
function fakeWindow(initial: unknown = null) {
  const entries: unknown[] = [initial];
  let at = 0;
  const on: Record<string, ((e: unknown) => void)[]> = {};
  const fire = (type: string, e: unknown) => on[type]?.forEach((f) => f(e));
  const history = {
    scrollRestoration: "auto",
    get state() {
      return entries[at];
    },
    pushState(s: unknown) {
      entries.splice(++at, Infinity, s);
    },
    replaceState(s: unknown) {
      entries[at] = s;
    },
    go(d: number) {
      setTimeout(() => {
        at += d;
        fire("popstate", { state: entries[at] });
      });
    },
  };
  return {
    win: { history, addEventListener: (t: string, f: (e: unknown) => void) => void (on[t] ??= []).push(f) } as unknown as Window,
    go: async (d: number) => {
      history.go(d);
      await settle();
    },
    esc: async (e = {}) => {
      fire("keydown", { key: "Escape", ...e });
      await settle();
    },
    at: () => at,
  };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

/** 閉じると名前が log に残り、重なりから外れるもの */
function opener(layers: ReturnType<typeof createLayers>, log: string[]) {
  return (name: string) => {
    const remove = layers.open(() => {
      log.push(name);
      remove();
    });
    return remove;
  };
}

function setup(initial?: unknown) {
  const w = fakeWindow(initial);
  const log: string[] = [];
  const counts: number[] = [];
  return { w, log, counts, open: opener(createLayers(w.win, (n) => counts.push(n)), log) };
}

describe("重ねて開くもの", () => {
  it("「戻る」で上から 1 枚ずつ閉じる", async () => {
    const { w, log, counts, open } = setup();
    open("一覧");
    await settle();
    open("作例");
    await settle();
    expect(w.at()).toBe(2);
    await w.go(-1);
    expect(log).toEqual(["作例"]);
    await w.go(-1);
    expect(log).toEqual(["作例", "一覧"]);
    expect(w.at()).toBe(0);
    expect(counts.at(-1)).toBe(0);
  });

  it("Esc もいちばん上だけを閉じ、履歴も戻す。日本語の変換中は閉じない", async () => {
    const { w, log, open } = setup();
    open("一覧");
    open("作例");
    await settle();
    await w.esc({ isComposing: true });
    expect(log).toEqual([]);
    await w.esc();
    expect(log).toEqual(["作例"]);
    expect(w.at()).toBe(1);
  });

  it("まとめて閉じると、積んだ分だけ履歴を戻し、ほかのものを閉じない", async () => {
    const { w, log, open } = setup();
    const a = open("一覧");
    const b = open("作例");
    await settle();
    a();
    b();
    await settle();
    expect(w.at()).toBe(0);
    expect(log).toEqual([]);
  });

  it("閉じるのと同時に別のものを開いても、履歴は 1 つのまま", async () => {
    const { w, log, open } = setup();
    const a = open("一覧");
    await settle();
    a();
    open("推奨");
    await settle();
    expect(w.at()).toBe(1);
    expect(log).toEqual([]);
  });

  it("履歴を戻している途中に開いたものは閉じない", async () => {
    const { w, log, open } = setup();
    const a = open("一覧");
    await settle();
    a();
    await Promise.resolve();
    open("推奨");
    await settle();
    expect(log).toEqual([]);
    expect(w.at()).toBe(1);
    await w.go(-1);
    expect(log).toEqual(["推奨"]);
  });

  it("閉じたあとの「進む」では何も開かず、元の深さに戻る", async () => {
    const { w, open } = setup();
    open("一覧");
    await settle();
    await w.go(-1);
    await w.go(1);
    expect(w.at()).toBe(0);
  });

  it("開いたまま再読み込みしたら 0 から数え直す", async () => {
    const { w, log, open } = setup({ layer: 1 });
    open("一覧");
    await settle();
    await w.go(-1);
    expect(log).toEqual(["一覧"]);
  });
});
