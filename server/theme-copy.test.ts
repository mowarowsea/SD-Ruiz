import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// web/src/theme.css (画面の色) は自作サービス共通の配色 (隣のフォルダの platform-kit/theme/theme.css) の写し。
// 写しは手で直さず、本体を直してから写し直す決まりなので、ずれていたら写し直し忘れか、写しを直接いじったか。
// platform-kit が手元に無い環境では比べようがないので飛ばす。改行コードの違いはずれに数えない。
// (node:fs を使うので、Node の型がある server 側に置いている)
const copy = fileURLToPath(new URL("../web/src/theme.css", import.meta.url));
const master = fileURLToPath(new URL("../../platform-kit/theme/theme.css", import.meta.url));
const text = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

it.skipIf(!existsSync(master))("共通の配色の写し (web/src/theme.css) が platform-kit の本体とずれていない", () => {
  expect(existsSync(copy), `写しがありません: ${copy}`).toBe(true);
  expect(text(copy) === text(master), `写しが本体 ${master} とずれています。本体を直してから写し直す`).toBe(true);
});

// theme.css が url(fonts/...) で読む字も、theme.css の隣の fonts/ に本体と同じ物を置く
// (platform-kit の src/drift.ts の THEME_FONTS と同じ並び)
const FONTS = ["dm-sans-latin-wght.woff2", "jetbrains-mono-latin-wght.woff2"];
it.skipIf(!existsSync(master))("共通の字の写し (web/src/fonts/) が platform-kit の本体とずれていない", () => {
  for (const f of FONTS) {
    const mine = fileURLToPath(new URL(`../web/src/fonts/${f}`, import.meta.url));
    const real = fileURLToPath(new URL(`../../platform-kit/theme/fonts/${f}`, import.meta.url));
    expect(existsSync(mine), `字の写しがありません: ${mine}`).toBe(true);
    expect(readFileSync(mine).equals(readFileSync(real)), `字の写しが本体 ${real} とずれています`).toBe(true);
  }
});
