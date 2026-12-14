# 見た目は共通テーマの写しを当て、色はテーマ色から作る（今は暗い表示だけ）

> 状態: 採用
> 日付: 2026-12-10
> 仕様: [SPEC.md](../../SPEC.md)「対象範囲」（文字・デザイン）
> 主なコード: `web/src/theme.css`, `web/src/index.css`, `web/src/fonts/`, `server/theme-copy.test.ts`

## 決めたこと

- `web/src/theme.css` は platform-kit の写しで、SD-Ruiz はテーマ色を `--seed` に書くだけ（暗い表示で見えるアクセントが元の `#c99bab` になる）。
  `<html data-theme="dark">` で暗い表示に固定している。写しのずれは `server/theme-copy.test.ts` が見張る
- 字: 本文は英数字だけ DM Sans（日本語は OS の字）。等幅の JetBrains Mono は Google Fonts から読むのをやめ同梱にした。題字の DM Serif はそのまま
- 字の大きさ・角の丸みは共通の段へ寄せ、`text-[11px]` などの決め打ちを置き換えた
- 画面上の帯は共通の形（半透明 + ぼかし・高さ 48px・下に線の張り付く帯、ロゴは絵 28 + 名前 18）。本文と帯の中身は共通の幅。画面下のメニューはそのまま

判断の全体（色の決め方・棄却した配色案・写しで配る理由）は LocalLauncher の docs/adr（共通テーマ）と、DryEyes の docs/adr（写し）にある。
