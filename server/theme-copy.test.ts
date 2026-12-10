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
