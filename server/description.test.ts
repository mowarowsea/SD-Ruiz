import { describe, expect, it } from "vitest";
import { htmlToBlocks } from "./description.js";

const short = (html: string) => htmlToBlocks(html).map((b) => [b.kind, b.depth, b.text]);

describe("htmlToBlocks", () => {
  it("見出し・段落・入れ子の箇条書きに分ける (li の中の p で 2 つに割れない)", () => {
    expect(short('<h1 id="v">Versions</h1><p>Use <strong>8</strong> steps.</p><ul><li><p>Base</p><ul><li><p>raw</p></li></ul></li><li><p>Turbo</p></li></ul><p>end</p>')).toEqual([
      ["h", 0, "Versions"],
      ["p", 0, "Use 8 steps."],
      ["li", 0, "Base"],
      ["li", 1, "raw"],
      ["li", 0, "Turbo"],
      ["p", 0, "end"],
    ]);
  });

  it("太字だけの短い段落は見出しにする。一部だけ太字・箇条書きの中はそのまま", () => {
    expect(short("<p><strong>Improvements</strong></p><p><b>Note:</b> x</p><ul><li><p><strong>Base</strong></p></li></ul>")).toEqual([
      ["h", 0, "Improvements"],
      ["p", 0, "Note: x"],
      ["li", 0, "Base"],
    ]);
  });

  it("br は改行、文字参照は戻す。画像や空の段落は出さない", () => {
    expect(short('<p>a<br />b &amp;lt; &#39;x&#x27;</p><p>&nbsp;</p><p><img src="x"></p>')).toEqual([["p", 0, "a\nb &lt; 'x'"]]);
  });

  it("pre は字下げと改行を残す", () => {
    expect(short("<pre><code>a\n  b\n</code></pre><p>c</p>")).toEqual([
      ["pre", 0, "a\n  b"],
      ["p", 0, "c"],
    ]);
  });

  it("空なら空、タグの無い文もそのまま", () => {
    expect(short("")).toEqual([]);
    expect(short("plain 1 < 2")).toEqual([["p", 0, "plain 1 < 2"]]);
  });
});
