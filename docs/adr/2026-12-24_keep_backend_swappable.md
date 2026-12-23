# バックエンドは Forge Neo のまま使い、Neo だけに通じるところは決まった場所に閉じ込めておく

> 状態: 採用
> 日付: 2026-12-24
> 仕様: [CLAUDE.md](../../CLAUDE.md)「守ること」、[SPEC.md](../../SPEC.md)「構成」
> 主なコード: `server/forge.ts`, `server/jobs.ts`, `server/speed.ts`, `server/gallery.ts`, `web/src/infotext.ts`, `forge-extensions/`

## 背景

Forge の派生が 3 つあり、どれに乗っているのがよいかを 2026-12-24 に GitHub の記録で比べた。

- 本家 (lllyasviel): 2025-06-26 で本体の更新が止まっている。Anima に対応する処理が見当たらない
- Forge Neo (Haoming02): ほぼ毎週更新。最新は 2.34 (2026-12-11)。手元は 2.28.1 の少し後
- reForge (Panchovix): 2026-12-07〜23 に 363 コミット。土台を ComfyUI ベースに作り替えた直後で、Anima に対応し、APG と Spectrum を内蔵

## 決めたこと

- いまは Neo のまま。将来の乗り換え (有力なのは reForge) はありうるので、Neo の仕様に頼るところを広げない
- 頼るところは次の場所に置く。ほかの場所や画面 (`web/`) に、Forge の項目名・API のパス・スクリプト名を直接書かない
  - API のパスと応答の形: `forge.ts`
  - 生成リクエストの項目名 (`forge_additional_modules` など): `jobs.ts` の組み立て
  - 拡張のスクリプト名と引数の並び: `speed.ts` と `forge-extensions/`
  - IIB の API: `gallery.ts`
  - 拡張が生成情報に残す項目の読み取り: `web/src/infotext.ts`
- 切り替えの仕組み (バックエンドごとの差し替え口) は、乗り換えるときに作る

乗り換えるときに確かめること (reForge のソースを 2026-12-24 に見た範囲。動かしてはいない):

- `/sdapi/v1/sd-modules` と `forge_additional_modules` が `modules/` の主なファイルに見当たらない (TE / VAE の渡し方が変わる)
- Dynamic Prompts と IIB は reForge 用のフォークが要る
- 自作拡張が使う `backend.sampling` が無い。APG と Spectrum は内蔵のものに替えられるかもしれない
- Neo を残したまま別のフォルダに入れ、`tools/bench.ts` で同じ Seed の速さと画質を比べてから決める

## 棄却した案

- いま reForge に乗り換える — 作り替えの直後で変化が激しく、裏方として安定して動いてほしい用途に合わない。速さや画質が良くなるかも分かっていない
- 先に複数のバックエンドに対応する層を作る — 相手の仕様がまだ動いていて、使わない抽象化になる
