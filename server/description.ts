// Civitai の説明文 (HTML) を、画面で組み直せる段落の並びにする。HTML のまま画面に渡さない (他人の書いた HTML なので)

export interface Block {
  /** h: 見出し / p: 段落 / li: 箇条書き / pre: コードやプロンプト (訳さない) */
  kind: "h" | "p" | "li" | "pre";
  text: string;
  /** 箇条書きの深さ (0〜) */
  depth: number;
}

const named: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    if (name) return named[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

export function htmlToBlocks(html: string): Block[] {
  const out: Block[] = [];
  let buf = "";
  let lists = 0;
  let heading = false;
  let pre = false;
  let bold = 0;
  /** いまの段落に太字でない文字がある */
  let plain = false;
  /** <li> に入って、まだ中身を出していない */
  let marker = false;
  const flush = () => {
    const raw = decode(buf);
    const text = pre ? raw.replace(/^\n+|\s+$/g, "") : raw.replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    // 太字だけの短い段落は、見出しのつもりで書かれている (h タグを使わない人が多い)
    const title = heading || (!plain && !marker && !lists && text.length <= 80 && !text.includes("\n"));
    buf = "";
    plain = false;
    if (!text.trim()) return;
    out.push({ kind: pre ? "pre" : title ? "h" : marker ? "li" : "p", text, depth: Math.max(0, lists - 1) });
    marker = false;
  };
  for (const [all, close, name] of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)([a-z][a-z0-9]*)[^>]*>|[^<]+|</gi)) {
    const tag = name?.toLowerCase();
    if (!tag) {
      buf += pre ? all : all.replace(/\s+/g, " ");
      if (!bold && decode(all).trim()) plain = true;
    } else if (tag === "strong" || tag === "b") bold = Math.max(0, bold + (close ? -1 : 1));
    else if (tag === "br") buf += "\n";
    else if (/^(p|div|blockquote|table|tr|hr)$/.test(tag)) flush();
    else if (/^(h[1-6]|pre|li|ul|ol)$/.test(tag)) {
      flush();
      if (tag === "pre") pre = !close;
      else if (tag === "li") marker = !close;
      else if (tag[0] === "h") heading = !close;
      else lists = Math.max(0, lists + (close ? -1 : 1));
    } else if (/^t[dh]$/.test(tag)) buf += " ";
  }
  flush();
  return out;
}
