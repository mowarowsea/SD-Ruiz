import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Gallery } from "./gallery.js";
import { tempDir } from "./testing/tmp.js";
import { commonDir, moveModelToTrash, Trash, type TrashDeps } from "./trash.js";
import { Wildcards } from "./wildcards.js";

let tmp: ReturnType<typeof tempDir>;
let trashDir: string;
let models: { checkpoint: string; lora: string };
let wildcardDir: string;
let grids: string;
let images: string;
let saved: string;
beforeEach(() => {
  tmp = tempDir();
  trashDir = join(tmp.dir, "Trash");
  models = { checkpoint: join(tmp.dir, "models", "Stable-diffusion"), lora: join(tmp.dir, "models", "Lora") };
  wildcardDir = join(tmp.dir, "wildcards");
  grids = join(tmp.dir, "output", "grids");
  images = join(tmp.dir, "output", "images");
  saved = join(tmp.dir, "Saved");
  for (const d of [...Object.values(models), wildcardDir, grids, images, saved]) mkdirSync(d, { recursive: true });
});
afterEach(() => tmp.remove());

function put(path: string, body = "x") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  return path;
}

const restoredTags: Record<string, number[]>[] = [];
const trash = (deps: Partial<TrashDeps> = {}) =>
  new Trash({
    dir: async () => trashDir,
    imageRoots: async () => [grids, images, saved],
    savedDir: async () => saved,
    imagesRestored: async (t) => void restoredTags.push(t),
    modelRoot: async (kind) => models[kind],
    wildcardDir,
    ...deps,
  });

describe("moveModelToTrash", () => {
  it("本体と名前の決まった付随ファイルだけを移し、元の場所を書いておく (foo.v2.safetensors は巻き込まない)", async () => {
    const dir = models.lora;
    for (const f of ["foo.safetensors", "foo.preview.png", "foo.cm-info.json", "foo.json", "foo.v2.safetensors", "foo.v2.png", "bar.safetensors"]) writeFileSync(join(dir, f), "");
    const dest = join(trashDir, "models", "Lora");
    expect(await moveModelToTrash(join(dir, "foo.safetensors"), dest)).toEqual({ files: 4 });
    expect(readdirSync(dir).sort()).toEqual(["bar.safetensors", "foo.v2.png", "foo.v2.safetensors"]);
    expect(readdirSync(dest).sort()).toEqual(["foo.cm-info.json", "foo.json", "foo.preview.png", "foo.safetensors", "foo.safetensors.sd-ruiz-trash.json"]);
    expect(JSON.parse(readFileSync(join(dest, "foo.safetensors.sd-ruiz-trash.json"), "utf8")).from).toBe(join(dir, "foo.safetensors"));
  });

  it("同じ名前を前にも捨てていたら日時のフォルダに分ける", async () => {
    const dest = join(trashDir, "models", "Lora");
    put(join(models.lora, "foo.safetensors"), "1");
    await moveModelToTrash(join(models.lora, "foo.safetensors"), dest);
    put(join(models.lora, "foo.safetensors"), "2");
    await moveModelToTrash(join(models.lora, "foo.safetensors"), dest);
    const sub = readdirSync(dest).find((e) => !e.startsWith("foo."))!;
    expect(sub).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(existsSync(join(dest, sub, "foo.safetensors"))).toBe(true);
  });
});

describe("commonDir", () => {
  it("Windows のパスでも共通のフォルダを返す (大文字小文字は区別しない)", () => {
    expect(commonDir(["C:\\m\\Stable-diffusion\\sd\\anime\\a.safetensors", "C:\\m\\stable-diffusion\\sd\\semi-real\\b.safetensors"])).toBe(["C:", "m", "Stable-diffusion", "sd"].join(sep));
    expect(commonDir(["/m/Lora/x.safetensors"])).toBe(["", "m", "Lora"].join(sep));
    expect(commonDir([])).toBeNull();
  });
});

describe("Trash", () => {
  it("中身を画像 (バッチごと)・モデル・ワイルドカードに分けて一覧する。当てはまらないものは other", async () => {
    put(join(trashDir, "2026-10-06T11-20-08-delete", "grids", "2026-10-01", "grid-0001.jpg"));
    put(join(trashDir, "2026-10-06T11-20-08-delete", "images", "2026-10-01", "00001-1.png"));
    put(join(trashDir, "models", "Stable-diffusion", "old.safetensors"), "12345");
    put(join(trashDir, "models", "Stable-diffusion", "old.preview.png"));
    put(join(trashDir, "models", "Lora", "2026-10-07T00-00-00", "lo.safetensors"));
    put(join(trashDir, "models", "Lora", "orphan.png"));
    put(join(trashDir, "wildcards", "chara", "foo-2026-10-08T01-02-03.txt"));
    const { items, other } = await trash().list();
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(byId["2026-10-06T11-20-08-delete"]).toMatchObject({
      kind: "image",
      label: "delete",
      name: "grid-0001.jpg",
      files: 2,
      at: Date.parse("2026-10-06T11:20:08Z"),
      preview: true,
      restoreTo: `${grids}, ${images}`,
    });
    expect(byId["models/Stable-diffusion/old.safetensors"]).toMatchObject({ kind: "checkpoint", name: "old", files: 2, bytes: 6, preview: true, restoreTo: join(models.checkpoint, "old.safetensors") });
    expect(byId["models/Lora/2026-10-07T00-00-00/lo.safetensors"]).toMatchObject({ kind: "lora", name: "lo", preview: false, at: Date.parse("2026-10-07T00:00:00Z") });
    // 同じ名前を捨てたときに付けた日時は戻すときに外す
    expect(byId["wildcards/chara/foo-2026-10-08T01-02-03.txt"]).toMatchObject({ kind: "wildcard", name: "chara/foo", restoreTo: join(wildcardDir, "chara", "foo.txt") });
    expect(other).toEqual({ files: 1, bytes: 1 });
  });

  it("モデルを戻すと、記録した元の場所 (サブフォルダ) へ付随ファイルごと戻る", async () => {
    const file = put(join(models.lora, "sub", "foo.safetensors"));
    put(join(models.lora, "sub", "foo.preview.png"));
    await moveModelToTrash(file, join(trashDir, "models", "Lora"));
    const t = trash();
    const [item] = (await t.list()).items;
    expect(item).toMatchObject({ kind: "lora", restoreTo: file, files: 2 });
    expect(await t.restore([item.id])).toEqual({ restored: 1, failed: [], kinds: ["lora"] });
    expect(readdirSync(join(models.lora, "sub")).sort()).toEqual(["foo.preview.png", "foo.safetensors"]);
    expect((await t.list()).items).toEqual([]);
    expect(existsSync(join(trashDir, "models"))).toBe(false); // 空になったフォルダは消す
  });

  it("戻す先に同じ名前があれば戻さない。戻す先が分からなければ戻せない", async () => {
    put(join(trashDir, "models", "Stable-diffusion", "dup.safetensors"));
    put(join(models.checkpoint, "dup.safetensors"));
    const r = await trash().restore(["models/Stable-diffusion/dup.safetensors"]);
    expect(r.restored).toBe(0);
    expect(r.failed[0].error).toMatch(/同じ名前/);
    expect(existsSync(join(trashDir, "models", "Stable-diffusion", "dup.safetensors"))).toBe(true);

    const t = trash({ modelRoot: async () => null });
    expect((await t.list()).items[0].restoreTo).toBeNull();
    expect((await t.restore(["models/Stable-diffusion/dup.safetensors"])).failed[0].error).toMatch(/戻す先が分かりません/);
  });

  it("選んだものだけ完全に削除する。知らない ID は無視する", async () => {
    put(join(trashDir, "models", "Lora", "a.safetensors"), "123");
    put(join(trashDir, "models", "Lora", "a.preview.png"));
    put(join(trashDir, "models", "Lora", "b.safetensors"));
    const t = trash();
    expect(await t.remove(["models/Lora/a.safetensors", "../../etc", "nope"])).toEqual({ deleted: 1, bytes: 4 });
    expect(readdirSync(join(trashDir, "models", "Lora"))).toEqual(["b.safetensors"]);
    await t.empty();
    expect(existsSync(trashDir)).toBe(false);
    expect(await t.list()).toEqual({ dir: trashDir, items: [], other: { files: 0, bytes: 0 } });
  });

  it("ワイルドカードは消したときの名前に戻る (同じ名前を 2 回捨てても)", async () => {
    const wc = new Wildcards(wildcardDir, async () => trashDir);
    put(join(wildcardDir, "chara", "foo.txt"), "a");
    await wc.remove("chara/foo");
    put(join(wildcardDir, "chara", "foo.txt"), "b");
    await wc.remove("chara/foo");
    const t = trash();
    const items = (await t.list()).items;
    expect(items.map((i) => [i.kind, i.name])).toEqual([
      ["wildcard", "chara/foo"],
      ["wildcard", "chara/foo"],
    ]);
    const r = await t.restore(items.map((i) => i.id));
    expect(r.restored).toBe(1);
    expect(r.failed).toHaveLength(1); // 2 つ目は同じ名前があるので残す
    expect(readdirSync(join(wildcardDir, "chara"))).toEqual(["foo.txt"]);
  });

  it("画像を戻すと元のフォルダへ。保管庫から消したものはタグも戻る", async () => {
    const g = new Gallery("http://forge.test", { gridFolders: [grids], imageFolders: [images], iibDb: null, trashDir, savedDir: saved });
    const grid = put(join(grids, "2026-10-01", "grid-0001-1-20261001100000.jpg"));
    const src = put(join(images, "2026-10-01", "00001-1-20261001100000.png"));
    const kept = put(join(saved, "2026-09-01_grid-0002.png"));
    writeFileSync(join(saved, ".sd-ruiz-tags.json"), JSON.stringify({ "2026-09-01_grid-0002.png": [2] }));
    await g.remove(grid);
    await g.remove(kept);
    const t = new Trash({
      dir: () => g.trashDir(),
      imageRoots: () => g.trashRoots(),
      savedDir: () => g.savedDir(),
      imagesRestored: (tags) => g.restoredFromTrash(tags),
      modelRoot: async () => null,
      wildcardDir: null,
    });
    const items = (await t.list()).items;
    expect(items.map((i) => `${i.kind} ${i.files}`).sort()).toEqual(["image 1", "image 2"]);
    expect(existsSync(grid) || existsSync(src) || existsSync(kept)).toBe(false);
    expect(await t.restore(items.map((i) => i.id))).toMatchObject({ restored: 2, failed: [] });
    expect([existsSync(grid), existsSync(src), existsSync(kept)]).toEqual([true, true, true]);
    expect(JSON.parse(readFileSync(join(saved, ".sd-ruiz-tags.json"), "utf8"))).toEqual({ "2026-09-01_grid-0002.png": [2] });
    expect(existsSync(trashDir) ? readdirSync(trashDir) : []).toEqual([]);
  });
});
