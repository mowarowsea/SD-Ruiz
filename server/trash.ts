// ゴミ箱フォルダ: 画像・モデル・ワイルドカードを消すときの移し先。種類ごとの一覧、完全な削除、元の場所へ戻す
//
// 中身の作り (移す側は gallery.ts / このファイルの moveModelToTrash / wildcards.ts)
// - <日時>-delete/ <日時>-cleanup/  画像 (1 回の削除・整理ごとに 1 つ)。中は <出力フォルダの名前>/<相対パス> (保管庫は Saved/)。
//   捨てた日時と保管庫のタグは中の .sd-ruiz-trash.json に書いておく (保管庫から出すとタグの記録が消えるので)
// - models/Stable-diffusion/ models/Lora/  モデルと付随ファイル。同じ名前を前にも捨てていたら <日時>/ の下
// - wildcards/<名前>.txt
// モデルとワイルドカードは元の場所を <捨てたファイル>.sd-ruiz-trash.json ({ from, at }) に書いておく。
// 記録の無い古いもの (2026-11-12 より前) は戻し先を推定する: 画像は出力フォルダの名前、モデルは Forge の一覧の共通のフォルダ、
// ワイルドカードは wildcards/ からの相対パス

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { modelExt, previewSuffixes, sidecarSuffixes, stemOf } from "./library.js";

export type TrashKind = "image" | "checkpoint" | "lora" | "wildcard";

export interface TrashItem {
  /** ゴミ箱フォルダからの相対パス (/ 区切り)。削除・復元で指定する */
  id: string;
  kind: TrashKind;
  /** 画像はバッチの代表 (grid があれば grid) のファイル名、モデルは拡張子なし、ワイルドカードは戻すときの名前 */
  name: string;
  /** 画像: 1 枚ずつの削除 (delete) か整理 (cleanup) か */
  label?: "delete" | "cleanup";
  files: number;
  bytes: number;
  /** 捨てた日時 (ms)。分からなければ null */
  at: number | null;
  /** サムネイルを出せる */
  preview: boolean;
  /** 戻す先 (画像はフォルダ、ほかはファイル)。決められなければ null (戻せない) */
  restoreTo: string | null;
}

interface Entry extends TrashItem {
  /** 消すときに消すもの (ファイルかフォルダ) */
  paths: string[];
  previewPath: string | null;
}

export interface TrashDeps {
  dir(): Promise<string>;
  /** 画像を戻す先の候補 (出力フォルダと保管庫)。ゴミ箱の中の <名前>/ をフォルダ名で引き当てる */
  imageRoots(): Promise<string[]>;
  /** 保管庫のフォルダ (戻した画像のタグを書き戻す先) */
  savedDir(): Promise<string>;
  /** 画像を戻したあとに呼ぶ。保管庫へ戻した画像のタグ (ファイル名 → タグ ID) を書き戻し、一覧を読み直す */
  imagesRestored(savedTags: Record<string, number[]>): Promise<void>;
  /** 記録の無い古いモデルを戻す先 (分からなければ null) */
  modelRoot(kind: "checkpoint" | "lora"): Promise<string | null>;
  /** ワイルドカードのフォルダ */
  wildcardDir: string | null;
}

const recordSuffix = ".sd-ruiz-trash.json";
const batchRecord = ".sd-ruiz-trash.json";
const modelDirs = { checkpoint: "Stable-diffusion", lora: "Lora" } as const;

export const trashStamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
/** "2026-10-06T11-20-08" (UTC) → ms */
const parseStamp = (s: string) => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(s);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
};

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** ゴミ箱へ移したファイルの横に元の場所を書いておく */
export async function writeOrigin(trashed: string, from: string) {
  await writeFile(trashed + recordSuffix, JSON.stringify({ from, at: Date.now() }));
}

/** 画像のバッチの記録 (保管庫のタグ) */
export async function writeBatchRecord(batchDir: string, savedTags: Record<string, number[]>) {
  await mkdir(batchDir, { recursive: true });
  await writeFile(join(batchDir, batchRecord), JSON.stringify({ at: Date.now(), savedTags }));
}

/** 別のドライブなら rename できないので、コピーしてから消す */
export async function moveFile(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await copyFile(from, to);
    await unlink(from);
  }
}

/**
 * モデルファイルを付随ファイル (プレビュー・メタデータ) ごとゴミ箱フォルダの dest/ へ移し、元の場所を書いておく。
 * 付随ファイルは名前が決まっているものだけ (「foo.」で始まる別のモデル foo.v2.safetensors を巻き込まない)
 */
export async function moveModelToTrash(modelPath: string, dest: string) {
  const stem = stemOf(modelPath);
  const sidecars = sidecarSuffixes.map((s) => stem + s).filter((p) => p !== modelPath && existsSync(p));
  // 同じ名前を前にも捨てていたら日時を付けたフォルダに分ける
  if (existsSync(join(dest, basename(modelPath)))) dest = join(dest, trashStamp());
  // 本体を先に動かす。読み込み中で動かせなければここで失敗し、付随ファイルも残る
  for (const p of [modelPath, ...sidecars]) await moveFile(p, join(dest, basename(p)));
  await writeOrigin(join(dest, basename(modelPath)), modelPath);
  return { files: 1 + sidecars.length };
}

async function walkFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

/** ファイルたちに共通のフォルダ (大文字小文字は区別しない)。無ければ null */
export function commonDir(files: string[]) {
  const dirs = files.map((p) => dirname(p).split(/[\\/]/));
  if (!dirs.length) return null;
  let n = dirs[0].length;
  const same = (d: string[]) => d.length >= n && d.slice(0, n).join("/").toLowerCase() === dirs[0].slice(0, n).join("/").toLowerCase();
  for (const d of dirs) while (n > 0 && !same(d)) n--;
  return n ? dirs[0].slice(0, n).join(sep) : null;
}

const sizeOf = (paths: string[]) => paths.reduce((s, p) => s + statSync(p).size, 0);
const posix = (p: string) => p.split(sep).join("/");

export class TrashError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}

export class Trash {
  constructor(private readonly deps: TrashDeps) {}

  dir() {
    return this.deps.dir();
  }

  /** 中身を種類ごとに。どれにも当てはまらないもの (付随ファイルだけ残ったものなど) は other に数える */
  async list(): Promise<{ dir: string; items: TrashItem[]; other: { files: number; bytes: number } }> {
    const { dir, entries, other } = await this.scan();
    return { dir, items: entries.map(({ paths: _p, previewPath: _v, ...item }) => item), other: { files: other.length, bytes: sizeOf(other) } };
  }

  private async scan() {
    const dir = await this.deps.dir();
    const all = await walkFiles(dir);
    const claimed = new Set<string>();
    const entries: Entry[] = [];
    const roots = await this.deps.imageRoots().catch(() => [] as string[]);

    // 画像のバッチ
    for (const e of existsSync(dir) ? await readdir(dir, { withFileTypes: true }) : []) {
      const m = /^(.+)-(delete|cleanup)$/.exec(e.name);
      if (!e.isDirectory() || !m) continue;
      const batch = join(dir, e.name);
      const files = await walkFiles(batch);
      files.forEach((f) => claimed.add(f));
      const images = files.filter((f) => basename(f) !== batchRecord);
      if (!images.length) continue;
      const record = readJson<{ at?: number }>(join(batch, batchRecord));
      const preview = images.find((f) => /grid/i.test(basename(f))) ?? images[0];
      const parts = [...new Set(images.map((f) => relative(batch, f).split(sep)[0]))].sort();
      const targets = parts.map((p) => roots.find((r) => basename(r).toLowerCase() === p.toLowerCase()));
      entries.push({
        id: e.name,
        kind: "image",
        name: basename(preview),
        label: m[2] as "delete" | "cleanup",
        files: images.length,
        bytes: sizeOf(images),
        at: record?.at ?? parseStamp(m[1]),
        preview: true,
        previewPath: preview,
        restoreTo: targets.every((t) => t) ? (targets as string[]).join(", ") : null,
        paths: [batch],
      });
    }

    // モデル
    for (const kind of ["checkpoint", "lora"] as const) {
      const base = join(dir, "models", modelDirs[kind]);
      let fallback: string | null | undefined;
      for (const f of all.filter((p) => p.startsWith(base + sep) && modelExt.test(p))) {
        const stem = stemOf(f);
        const sidecars = sidecarSuffixes.map((s) => stem + s).filter((p) => p !== f && existsSync(p));
        const record = f + recordSuffix;
        const files = [f, ...sidecars];
        [...files, record].forEach((p) => claimed.add(p));
        const origin = readJson<{ from?: string; at?: number }>(record);
        if (!origin?.from && fallback === undefined) fallback = await this.deps.modelRoot(kind).catch(() => null);
        const previewPath = previewSuffixes.map((s) => stem + s).find((p) => sidecars.includes(p)) ?? null;
        entries.push({
          id: posix(relative(dir, f)),
          kind,
          name: basename(stem),
          files: files.length,
          bytes: sizeOf(files),
          at: origin?.at ?? parseStamp(basename(dirname(f))),
          preview: !!previewPath,
          previewPath,
          restoreTo: origin?.from ?? (fallback ? join(fallback, basename(f)) : null),
          paths: existsSync(record) ? [...files, record] : files,
        });
      }
    }

    // ワイルドカード
    const wbase = join(dir, "wildcards");
    for (const f of all.filter((p) => p.startsWith(wbase + sep) && p.endsWith(".txt"))) {
      const record = f + recordSuffix;
      claimed.add(f);
      claimed.add(record);
      const origin = readJson<{ from?: string; at?: number }>(record);
      // 記録の無い古いものは wildcards/ からの相対パス (同じ名前を捨てたときに付けた日時は外す)
      const rel = posix(relative(wbase, f)).replace(/-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.txt$/, ".txt");
      const restoreTo = origin?.from ?? (this.deps.wildcardDir ? join(this.deps.wildcardDir, rel) : null);
      const name = restoreTo && this.deps.wildcardDir ? posix(relative(this.deps.wildcardDir, restoreTo)) : rel;
      entries.push({
        id: posix(relative(dir, f)),
        kind: "wildcard",
        name: name.replace(/\.txt$/, ""),
        files: 1,
        bytes: sizeOf([f]),
        at: origin?.at ?? null,
        preview: false,
        previewPath: null,
        restoreTo,
        paths: existsSync(record) ? [f, record] : [f],
      });
    }

    entries.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    return { dir, entries, other: all.filter((p) => !claimed.has(p)) };
  }

  private async find(ids: string[]) {
    const { dir, entries } = await this.scan();
    const byId = new Map(entries.map((e) => [e.id, e]));
    return { dir, found: ids.map((id) => byId.get(id)).filter((e) => e !== undefined) };
  }

  /** サムネイルにする画像のパス */
  async previewOf(id: string) {
    const { found } = await this.find([id]);
    return found[0]?.previewPath ?? null;
  }

  /** 選んだものを完全に削除する */
  async remove(ids: string[]) {
    const { dir, found } = await this.find(ids);
    let bytes = 0;
    for (const e of found) {
      for (const p of e.paths) rmSync(p, { recursive: true, force: true });
      bytes += e.bytes;
      await this.pruneEmpty(dir, dirname(e.paths[0]));
    }
    return { deleted: found.length, bytes };
  }

  /** 全部を完全に削除する */
  async empty() {
    rmSync(await this.deps.dir(), { recursive: true, force: true });
  }

  /**
   * 元の場所へ戻す。戻す先に同じ名前があるものは戻さない (画像はその 1 枚だけ残す)。
   * kinds は戻したものの種類 (呼んだ側が Forge に一覧を読み直してもらうため)
   */
  async restore(ids: string[]) {
    const { dir, found } = await this.find(ids);
    const failed: { id: string; name: string; error: string }[] = [];
    const kinds = new Set<TrashKind>();
    let restored = 0;
    for (const e of found) {
      try {
        if (!e.restoreTo) throw new TrashError("戻す先が分かりません");
        if (e.kind === "image") await this.restoreImages(e);
        else await this.restoreFile(e);
        restored++;
        kinds.add(e.kind);
      } catch (err) {
        failed.push({ id: e.id, name: e.name, error: (err as Error).message });
      }
      await this.pruneEmpty(dir, e.kind === "image" ? e.paths[0] : dirname(e.paths[0]));
    }
    return { restored, failed, kinds: [...kinds] };
  }

  private async restoreFile(e: Entry) {
    const target = e.restoreTo!;
    const [main, ...rest] = e.paths.filter((p) => !p.endsWith(recordSuffix));
    if (existsSync(target)) throw new TrashError(`戻す先に同じ名前があります: ${target}`, 409);
    // ワイルドカードは wildcards/ の外へ戻さない (記録を書き換えられていても)
    if (e.kind === "wildcard" && this.deps.wildcardDir && !resolve(target).startsWith(resolve(this.deps.wildcardDir) + sep)) throw new TrashError(`ワイルドカードのフォルダの外です: ${target}`);
    if (!modelExt.test(target) && e.kind !== "wildcard") throw new TrashError(`戻す先がモデルファイルではありません: ${target}`);
    await moveFile(main, target);
    // 付随ファイルは本体の横へ (名前はそのまま。本体の名前が変わっていればそれに合わせる)
    const stem = stemOf(target);
    const fromStem = stemOf(main);
    for (const p of rest) {
      const to = stem + p.slice(fromStem.length);
      if (!existsSync(to)) await moveFile(p, to);
    }
    rmSync(main + recordSuffix, { force: true });
  }

  private async restoreImages(e: Entry) {
    const batch = e.paths[0];
    const roots = await this.deps.imageRoots();
    const saved = await this.deps.savedDir().catch(() => null);
    const record = readJson<{ savedTags?: Record<string, number[]> }>(join(batch, batchRecord));
    const tags: Record<string, number[]> = {};
    let left = 0;
    let moved = 0;
    for (const f of await walkFiles(batch)) {
      if (basename(f) === batchRecord) continue;
      const [part, ...rest] = relative(batch, f).split(sep);
      const root = roots.find((r) => basename(r).toLowerCase() === part.toLowerCase());
      const to = root && join(root, ...rest);
      if (!to || existsSync(to)) {
        left++;
        continue;
      }
      await moveFile(f, to);
      moved++;
      const t = record?.savedTags?.[basename(f).toLowerCase()];
      if (t && saved && root.toLowerCase() === saved.toLowerCase()) tags[basename(f)] = t;
    }
    if (moved) await this.deps.imagesRestored(tags);
    if (left) throw new TrashError(`${left} 件は戻す先に同じ名前があるか、戻す先のフォルダが無いので残しました`, 409);
    rmSync(batch, { recursive: true, force: true });
  }

  /** 空になったフォルダを消す (ゴミ箱フォルダそのものは残す) */
  private async pruneEmpty(root: string, from: string) {
    const r = resolve(root);
    for (let d = resolve(from); d.startsWith(r + sep); d = dirname(d)) {
      try {
        if ((await readdir(d)).length) break;
        await rmdir(d);
      } catch {
        break;
      }
    }
  }
}
