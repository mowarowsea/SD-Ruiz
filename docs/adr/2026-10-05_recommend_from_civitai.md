# モデルの推奨設定は Civitai の説明文を LLM (Groq) で JSON にし、見せるだけで勝手に書き換えない

> 状態: 採用
> 日付: 2026-10-05（作例の保存と補充は 2026-10-07）
> 仕様: [SPEC.md](../../SPEC.md)「モデルの推奨設定と作例」
> 主なコード: `server/recommend.ts`, `web/src/recommend.ts`, `web/src/components/RecommendSheet.tsx`, `web/src/components/RecommendTip.tsx`

## 背景

txt2img 一発出しの品質を上げたい。モデルごとの推奨設定（Steps / CFG / Sampler など）は Civitai の説明文に自由な文で書かれていて、毎回読みに行くのは手間。

## 決めたこと

- 新しく見つけた Checkpoint は裏で Civitai の説明文と作例を取り、Groq（`openai/gpt-oss-120b`、JSON モード）で推奨設定の JSON にする
- 推奨は (i) で見せるだけ。値は勝手に変えない（タップでその値にできる）
- 付随ファイルの無いモデルは SHA256 を計算して by-hash で引く。数 GB 読むので結果は覚え、Civitai に聞けなかった時もハッシュは捨てない（2026-10-08）
- 作例の画像は手元に webp で保存し、取り直しに失敗した時・Civitai から消えた時は前のものを残す（2026-10-07）
- 作者の作例に生成情報が無ければ `withMeta=true` で補い、10 枚に満たなければほかの人の投稿から足す。決めた投稿者（`pinnedCivitaiUsers`、既定 Lizardon1025）は
  どのモデルにも同じプロンプトで比較画像を上げてくれるので、必ず取って先頭に出す
- 自動の取り直しは推奨だけにして、作例の画像を毎回落とし直さない（2026-10-08）

## 棄却した案

- 推奨値を生成画面へ自動で当てる — 使うかは自分で決める
