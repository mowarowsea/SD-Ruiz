import { describe, expect, it } from "vitest";
import { locate } from "./locate";

/** query の最初の当たりの住所を "kind:label" で */
const at = (text: string, query: string) => locate(text, text.indexOf(query)).map((p) => `${p.kind}:${p.label}`);

describe("locate", () => {
  it("行番号はいつも出す", () => {
    expect(at("1girl, smile", "smile")).toEqual(["line:1 行目"]);
    expect(at("1girl\nsmile", "smile")).toEqual(["line:2 行目"]);
  });

  it("#region は外側から順に、閉じたものは外す", () => {
    const text = "#region 髪\nblue hair\n#region 色\nred\n#endregion\nlong\n#endregion\nsmile";
    expect(at(text, "red")).toEqual(["line:4 行目", "region:髪", "region:色"]);
    expect(at(text, "long")).toEqual(["line:6 行目", "region:髪"]);
    expect(at(text, "smile")).toEqual(["line:8 行目"]);
  });

  it("#region の行そのものはその region に入れ、コメントとはしない", () => {
    expect(at("#region 髪の色\nred", "髪")).toEqual(["line:1 行目", "region:髪の色"]);
    expect(at("#region\nred", "red")).toEqual(["line:2 行目", "region:region"]);
  });

  it("{a|b|c} の何番目の選択肢か (入れ子の | は数えない)", () => {
    expect(at("{red|blue|green} hair", "blue")).toEqual(["line:1 行目", "choice:{2/3}"]);
    expect(at("{2$$red|blue}", "red")).toEqual(["line:1 行目", "choice:{1/2}"]);
    expect(at("{a {x|y}|b}", "y")).toEqual(["line:1 行目", "choice:{1/2}", "choice:{2/2}"]);
    expect(at("{a {x|y}|b}", "b}")).toEqual(["line:1 行目", "choice:{2/2}"]);
  });

  it("| の無い {} は選択肢として出さない", () => {
    expect(at("{red}", "red")).toEqual(["line:1 行目"]);
  });

  it("${name=...} の値の中なら変数名", () => {
    expect(at("${hair={red|blue}} ${hair}", "blue")).toEqual(["line:1 行目", "variable:$hair", "choice:{2/2}"]);
    // 使う側 ${hair} は値ではない
    expect(at("x ${hair}", "hair")).toEqual(["line:1 行目"]);
  });

  it("強調は掛け合わせた倍率", () => {
    expect(at("(blue hair:1.2)", "hair")).toEqual(["line:1 行目", "weight:×1.2"]);
    expect(at("((smile))", "smile")).toEqual(["line:1 行目", "weight:×1.21"]);
    expect(at("[smile]", "smile")).toEqual(["line:1 行目", "weight:×0.91"]);
  });

  it("コメントの中", () => {
    expect(at("smile # blue hair", "blue")).toEqual(["line:1 行目", "comment:コメント"]);
    expect(at("/* a\nblue */ x", "blue")).toEqual(["line:2 行目", "comment:コメント"]);
  });
});
