# 速さと画質の手当ては、Forge の拡張を生成ごとに付ける形で足し、ベンチマークで決める

> 状態: 採用
> 日付: 2026-10-11
> 仕様: [SPEC.md](../../SPEC.md)「対象範囲」（高速化・DMD2・PAG / APG）, [CLAUDE.md](../../CLAUDE.md)「開発」
> 主なコード: `server/speed.ts`, `server/precheck.ts`, `forge-extensions/ruiz-spectrum`, `forge-extensions/ruiz-guidance`, `tools/bench.ts`, `tools/score`

## 背景

一発出しの品質と、ガチャを回す速さを上げたい。ただし設定を作り込む手間は増やしたくない。効き目は感触でなく数字で見たい。

## 決めたこと

- `tools/bench.ts`: seed とプロンプトを固定して設定違いを生成し、時間・PSNR・VRAM・比較グリッドを `data/bench/` に残す。WD14 tagger でプロンプト追従も採点する
- 高速化（Spectrum）: 内蔵の Spectrum は cond / uncond を混ぜて落ちたので、直したものを `forge-extensions/ruiz-spectrum` に置く。SDXL 系だけ。
  2026-10-11 のベンチマークで 20 ステップ約 1.27 倍速、絵はほぼ変わらない
- DMD2: 最速（LoRA 1.0・LCM・8 ステップ・CFG 1、約 3.2 倍速、Negative が効かない）と Negative あり（LoRA 0.6・10 ステップ・CFG 2、約 2.1 倍速）の 2 段。
  フォームの値は変えず、BFF が送る直前に差し替える（`server/speed.ts`）。オフに戻せば元の値
- PAG / APG: `forge-extensions/ruiz-guidance`。PAG の強さは 2。APG は CFG 10 で送る。Spectrum は PAG の追加の計算を予測に混ぜないので重ねられる
- どれも生成ごとに `alwayson_scripts` で付けるので、Forge の再起動は要らない。説明文は詳しい説明より「いつ使うか・中身が何か」が分かる短い文にする

2026-10-11 のベンチマーク（8 seed）: PAG 2 は追従が上がった感触でトーンの変化も許容内。APG（CFG 10）は淡いトーンになり、雰囲気を変える機能としてはあり。
WD14 tagger の採点では差が誤差の範囲だった。

## 棄却した案

- PAG の強さ 3 — 陰影を描き込みすぎた
- 内蔵の Spectrum をそのまま使う — cond / uncond を混ぜて落ちる（`server/forge-knowledge.ts` にも足した）
