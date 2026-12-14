# Forge Neo は生成エンジンとしてだけ使い、本体に手を入れず REST API でつなぐ

> 状態: 採用
> 日付: 2026-10-01
> 仕様: [SPEC.md](../../SPEC.md)「コンセプト」「既存 UI の不満 (= 解決したいこと)」「構成」
> 主なコード: `server/forge.ts`, `server/app.ts`, `forge-extensions/`

## 背景

Forge Neo の Gradio UI は、長いプロンプトが読みにくい（強調・Dynamic Prompts のハイライトも訳も無い）、ロードが重い、余計な機能が多い、
Checkpoint の切り替えが直感的でない、見た目がダサい。主な操作はスマホ（Tailscale 越し）。

## 決めたこと

- Gradio UI を使わず、自作のフロント + BFF から `/sdapi/v1/*` だけで Forge を動かす。本体は一切変えないので、Forge は `git pull` で更新できる
- 生成処理に手を入れる時は Forge の拡張として `forge-extensions/<名前>/` に置き、Forge の `extensions/` からジャンクションでつなぐ
- 対象は txt2img だけ（img2img / inpaint / ControlNet / ADetailer / Hires fix は対象外）。一発出しの品質は上げたいが、時間をかけて仕上げるこだわりは無い
- 運用は LocalLauncher に 1 サービスとして登録し、Forge の起動・再起動・ログも LocalLauncher に頼む

## 棄却した案

- Forge 本体のコードを直す — 更新のたびに当て直しになる
- 生成完了の ntfy 通知（当初の仕様にあった）— 2026-10-01 のギャラリー実装と一緒に仕様から外した。SD-Ruiz には通知を出すべき場面が無い
