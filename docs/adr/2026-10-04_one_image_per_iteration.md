# 枚数は batch_size 1・n_iter N で送り、1 枚ずつ生成する

> 状態: 採用
> 日付: 2026-10-04
> 仕様: [CLAUDE.md](../../CLAUDE.md)「ファイルの名前の決まりごと (ギャラリー)」
> 主なコード: `server/jobs.ts`, `server/forge-knowledge.ts`

## 背景

Anima の LLM 系 Text Encoder は、バッチ内でプロンプトの長さが違うと落ちる。Dynamic Prompts で 1 枚ごとにプロンプトが変わるので、Batch 2 でよく踏んだ。

## 決めたこと

フォームの Batch は「枚数」として扱い、Forge には `batch_size: 1, n_iter: N` で送る。落ち方は `server/forge-knowledge.ts` にも足した。

