// 検索に当たったところの「住所」。プロンプトのどの入れ物の中にあるかを外側から順に並べる
//
// - 行番号
// - #region 名前 (入れ子なら外側から)
// - ${name=...} の値の中
// - {a|b|c} の何番目の選択肢か ({2$$a|b} も同じ)
// - 強調の倍率 ((tag:1.2) や [tag]。入れ子は掛け合わせた値)
// - コメントの中 (生成には効かない)

import { type ParseResult, parsePrompt } from "./parse";

export type PlaceKind = "line" | "region" | "variable" | "choice" | "weight" | "comment";

export interface Place {
  kind: PlaceKind;
  label: string;
}

/** text の pos にあるものの住所。parsed を渡せば解析し直さない */
export function locate(text: string, pos: number, parsed: ParseResult = parsePrompt(text)): Place[] {
  const out: Place[] = [];
  const lineNo = countLines(text, pos);
  out.push({ kind: "line", label: `${lineNo} 行目` });

  // #region は行で数える (コメントとして解析されるので parse の結果には出ない)
  const lines = text.split("\n");
  const open: string[] = [];
  let onDirective = false;
  for (let n = 1; n <= lines.length; n++) {
    const line = lines[n - 1];
    const region = /^\s*#region\b[ \t]*(.*)$/.exec(line);
    if (n === lineNo) {
      onDirective = !!region || /^\s*#endregion\b/.test(line);
      // #region の行そのものも、その region の住所に入れる
      if (region) open.push(region[1].trim() || "region");
      break;
    }
    if (region) open.push(region[1].trim() || "region");
    else if (/^\s*#endregion\b/.test(line)) open.pop();
  }
  for (const name of open) out.push({ kind: "region", label: name });

  // 括弧の入れ物 (外側から)
  const variableAt = new Map(parsed.variables.map((v) => [v.from + 1, v]));
  const separators = parsed.spans.filter((s) => s.kind === "separator").map((s) => s.from);
  const enclosing = parsed.pairs.filter((p) => p.open < pos && pos <= p.close).sort((a, b) => a.open - b.open);
  for (const p of enclosing) {
    if (text[p.open] !== "{") continue;
    const variable = variableAt.get(p.open);
    if (variable) {
      if (pos >= variable.valueFrom) out.push({ kind: "variable", label: `$${/^\$\{([\w-]+)/.exec(text.slice(variable.from))?.[1] ?? ""}` });
      continue;
    }
    // この括弧のすぐ内側の | だけを数える (入れ子の括弧の中の | は除く)
    const inner = parsed.pairs.filter((q) => q.open > p.open && q.close < p.close);
    const own = separators.filter((s) => s > p.open && s < p.close && !inner.some((q) => q.open < s && s < q.close));
    if (!own.length) continue;
    const index = own.filter((s) => s < pos).length + 1;
    out.push({ kind: "choice", label: `{${index}/${own.length + 1}}` });
  }

  const emphasis = parsed.emphasis.find((e) => e.from <= pos && pos < e.to);
  if (emphasis) out.push({ kind: "weight", label: `×${Number(emphasis.weight.toFixed(2))}` });

  if (!onDirective && parsed.spans.some((s) => s.kind === "comment" && s.from <= pos && pos < s.to)) out.push({ kind: "comment", label: "コメント" });
  return out;
}

function countLines(text: string, pos: number) {
  let n = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) n++;
  return n;
}
