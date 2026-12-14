// ギャラリー
//
// - ファイル一覧: 出力フォルダ (grid / 単体画像) を直接読む (IIB の検索 API は重く、ページ送りで重複も出るため)
// - 出力フォルダのタグ: IIB の DB (iib.db) を読み取り専用で参照する (保管庫を使う前に IIB で付けた分)
// - サムネイル・生成情報・プロンプト検索: IIB の API
// - 削除・整理: SD-Ruiz のゴミ箱フォルダへ移動する (ゴミ箱の中身の一覧・完全な削除・復元は trash.ts)
// - 保管庫 (Saved): タグ (Like / useful / temp など) を付けたものを移しておくフォルダ (Forge の「Save」ボタンの保存先と同じ)。
//   整理の対象にはならない。タグが全部外れたら出力フォルダへ戻す。保管庫のタグは保管庫の中の JSON に持つ (IIB では付けられないため)
//   名前は Forge の Save に合わせ、grid は "2026-10-01_grid-0020.jpg"、元画像は "<grid の名前>_<元の名前>"
//
// grid の元画像は、名前の末尾の生成 ID (job_timestamp) が同じ単体画像 ("grid-0020-<seed>-<ID>.jpg" と "00123-<seed>-<ID>.png")。
// SD-Ruiz が生成のたびにこの名前の書式を Forge に送る。古いデータ形式対応: ID の無いものは、
// 「1 つ前の grid から、この grid までの間に保存された単体画像」とみなす (Forge は単体画像を書いたあとに grid を書く)。
// バッチ 1 の生成 (grid なし) を取り違えないよう、grid との時間差と Seed でも絞る。

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { Worker } from "node:worker_threads";
import { ForgeError } from "./forge.js";
import { trashStamp, writeBatchRecord } from "./trash.js";

export type Kind = "grid" | "image";

export interface GalleryFile {
  path: string;
  name: string;
  /** 更新日時 (ms) */
  mtime: number;
  bytes: number;
  /** 保管庫 (Saved) にあるもの */
  saved?: boolean;
  /** 一覧で grid として扱うもの (元画像が sources に付く) */
  grid?: boolean;
  sources?: GalleryFile[];
  tags?: CustomTag[];
}

export interface CustomTag {
  id: number;
  name: string;
}

export interface GalleryOptions {
  gridFolders: string[] | null;
  imageFolders: string[] | null;
  iibDb: string | null;
  trashDir: string | null;
  savedDir: string | null;
}

const imageExt = /\.(png|jpe?g|webp|avif)$/i;
/** grid と元画像の保存時刻の差の上限 */
const sourceWindowMs = 2 * 60 * 1000;
const key = (p: string) => p.toLowerCase();
const under = (p: string, root: string) => key(p).startsWith(key(root) + "\\") || key(p).startsWith(key(root) + "/");
/** 保管庫の中で grid とみなす名前 ("grid-0205.png" "2026-04-02_grid-0079.png" "grid-0020-<seed>-<生成 ID>.jpg" など) */
const isGridName = (name: string) => /(^|[_-])grid-\d+(-\d+-\d{14})?\.(png|jpe?g|webp|avif)$/i.test(name);
/** "2026-10-01_grid-0020.jpg" → 日付フォルダと残りの名前 */
const splitDay = (name: string) => {
  const m = /^(\d{4}-\d{2}-\d{2})_(.+)$/.exec(name);
  return m ? { day: m[1], rest: m[2] } : { day: null, rest: name };
};

/** 同じ名前があれば "1_" "2_" … を前に付けて空いている名前にする */
function freePath(dir: string, name: string) {
  let p = join(dir, name);
  for (let n = 1; existsSync(p); n++) p = join(dir, `${n}_${name}`);
  return p;
}

/** PNG の生成情報 (tEXt / iTXt の parameters)。先頭の方だけ読む */
async function pngParameters(path: string): Promise<string | null> {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(512 * 1024);
    const { bytesRead: n } = await fh.read(buf, 0, buf.length, 0);
    let p = 8;
    while (p + 8 <= n) {
      const len = buf.readUInt32BE(p);
      const type = buf.toString("latin1", p + 4, p + 8);
      if (type === "IDAT" || type === "IEND" || p + 8 + len > n) break;
      if (type === "tEXt" || type === "iTXt") {
        const d = buf.subarray(p + 8, p + 8 + len);
        const z = d.indexOf(0);
        if (d.toString("latin1", 0, z) === "parameters") {
          if (type === "tEXt") return d.toString("latin1", z + 1);
          // iTXt: keyword(NUL) 圧縮フラグ 圧縮方式 言語(NUL) 翻訳キーワード(NUL) 本文
          let q = z + 3;
          q = d.indexOf(0, q) + 1;
          q = d.indexOf(0, q) + 1;
          return d.toString("utf8", q);
        }
      }
      p += 12 + len;
    }
    return null;
  } finally {
    await fh.close();
  }
}

/** items を同時に limit 個までの fn で処理する (何千ものファイルを一度に開かないよう) */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * ファイル名の末尾の生成 ID ("00123-<seed>-20261004153012.png" / "grid-0020-<seed>-20261004153012.jpg")。
 * 古いデータ形式対応: "00052-20260630093422.png" (Seed の代わりに日時) は数字が 1 組だけなので当てはまらない
 */
function fileJobId(name: string) {
  const m = /^(?:grid-)?\d+-\d+-(\d{14})\.\w+$/i.exec(name);
  return m ? m[1] : null;
}

/** ファイル名 "00025-2534786345.png" の Seed */
function fileSeed(name: string) {
  const m = /^\d+-(\d+)/.exec(name);
  return m ? Number(m[1]) : null;
}

/** iib.db のカスタムタグと、それが付いたパス。全走査で 1 秒ほどかかるので別スレッドで読む */
function readTags(db: string): Promise<{ all: CustomTag[]; rows: { path: string; id: number }[] }> {
  const code = `
    const { parentPort, workerData } = require("node:worker_threads");
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(workerData, { readOnly: true });
    try {
      const all = db.prepare("SELECT id, name FROM tag WHERE type = 'custom' ORDER BY id").all();
      const rows = all.length
        ? db.prepare("SELECT i.path AS path, it.tag_id AS id FROM image_tag it JOIN image i ON i.id = it.image_id WHERE it.tag_id IN (" + all.map((t) => t.id).join(",") + ")").all()
        : [];
      parentPort.postMessage({ all: all.map((t) => ({ id: t.id, name: t.name })), rows: rows.map((r) => ({ path: r.path, id: r.id })) });
    } finally {
      db.close();
    }
  `;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: db, execArgv: ["--no-warnings=ExperimentalWarning"] });
    w.once("message", resolve);
    w.once("error", reject);
    w.once("exit", (c) => c !== 0 && reject(new ForgeError(`タグの読み込みが終了コード ${c} で止まりました`)));
  });
}

/**
 * フォルダ (日付フォルダを含む) の中の画像。フォルダの更新日時が変わっていなければ前回の結果を使う。
 * 1 回の一覧で grid ごとに何十回も呼ばれるので、直近の走査結果は少しの間そのまま使い回す (移動・削除したら invalidate())
 * 返す配列は呼び出し元で共有するので書き換えないこと
 */
class FolderScanner {
  private dirs = new Map<string, { mtime: number; files: GalleryFile[] }>();
  private recent = new Map<string, { at: number; result: Promise<GalleryFile[]> }>();

  scan(roots: string[]): Promise<GalleryFile[]> {
    const k = roots.join("|");
    const r = this.recent.get(k);
    if (r && Date.now() - r.at < 3000) return r.result;
    const result = this.walkAll(roots);
    this.recent.set(k, { at: Date.now(), result });
    result.catch(() => this.recent.delete(k));
    return result;
  }

  invalidate() {
    this.recent.clear();
  }

  private async walkAll(roots: string[]): Promise<GalleryFile[]> {
    const out: GalleryFile[] = [];
    const walk = async (dir: string): Promise<void> => {
      let st;
      try {
        st = await stat(dir);
      } catch {
        return;
      }
      const cached = this.dirs.get(dir);
      const entries = await readdir(dir, { withFileTypes: true });
      const subdirs = entries.filter((e) => e.isDirectory()).map((e) => join(dir, e.name));
      let files: GalleryFile[];
      if (cached && cached.mtime === st.mtimeMs) files = cached.files;
      else {
        const found = await Promise.all(
          entries
            .filter((e) => e.isFile() && imageExt.test(e.name))
            .map(async (e) => {
              const p = join(dir, e.name);
              try {
                const s = await stat(p);
                return { path: p, name: e.name, mtime: s.mtimeMs, bytes: s.size };
              } catch {
                return null; // 途中で消えたファイル
              }
            }),
        );
        files = found.filter((f) => f !== null);
        this.dirs.set(dir, { mtime: st.mtimeMs, files });
      }
      out.push(...files);
      await Promise.all(subdirs.map(walk));
    };
    await Promise.all(roots.map(walk));
    return out.sort((a, b) => b.mtime - a.mtime);
  }
}

/**
 * 保管庫のタグ。保管庫は IIB のスキャン対象外でタグを付けられないので、保管庫の中の JSON に持つ
 * (ファイル名 → タグ ID)。記録の無いもの (Forge の Save で保存した分) は Like とみなす
 */
class SavedTags {
  private file: string;
  private data: Record<string, number[]>;

  constructor(dir: string) {
    this.file = join(dir, ".sd-ruiz-tags.json");
    try {
      this.data = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      this.data = {};
    }
  }

  get(name: string): number[] | undefined {
    return this.data[key(name)];
  }

  set(name: string, ids: number[]) {
    this.data[key(name)] = [...new Set(ids)];
    this.write();
  }

  delete(name: string) {
    if (!(key(name) in this.data)) return;
    delete this.data[key(name)];
    this.write();
  }

  private write() {
    writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}

export class Gallery {
  private readonly iib: string;
  private folders: { grid: string[]; image: string[] } | null = null;
  private readonly scanner = new FolderScanner();
  private tagCache: { at: number; map: Map<string, CustomTag[]>; all: CustomTag[] } | null = null;
  private mapCache: { sig: string; strict: Map<string, GalleryFile[]>; wide: Map<string, GalleryFile[]>; gridOfImage: Map<string, GalleryFile>; orphans: GalleryFile[] } | null = null;

  constructor(
    forgeUrl: string,
    private readonly opts: GalleryOptions,
  ) {
    this.iib = `${forgeUrl}/infinite_image_browsing`;
  }

  // ---- IIB API ----

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.iib}${path}`, { signal: AbortSignal.timeout(60_000), ...init });
    } catch (e) {
      throw new ForgeError(`IIB に接続できません: ${(e as Error).message}`);
    }
    if (!res.ok) throw new ForgeError(`IIB が ${res.status} を返しました: ${path} ${(await res.text().catch(() => "")).slice(0, 300)}`, res.status);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  private post<T>(path: string, body: unknown) {
    return this.request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  /** 表示するフォルダ。設定が無ければ IIB に登録されている追加パスを grid とそれ以外に分けて使う */
  async getFolders() {
    if (this.folders) return this.folders;
    let grid = this.opts.gridFolders;
    let image = this.opts.imageFolders;
    if (!grid || !image) {
      const s = await this.request<{ extra_paths: { path: string }[] }>("/global_setting");
      const paths = s.extra_paths.map((p) => p.path);
      grid ??= paths.filter((p) => /grid/i.test(p));
      image ??= paths.filter((p) => !/grid/i.test(p));
    }
    this.folders = { grid, image };
    return this.folders;
  }

  /** 保管庫。設定が無ければ単体画像フォルダの実体の隣の Saved (Forge の「Save」の保存先) */
  async savedDir() {
    if (this.opts.savedDir) return this.opts.savedDir;
    const first = (await this.getFolders()).image[0];
    if (!first) throw new ForgeError("保管庫のフォルダを決められません (config.json の savedDir を設定してください)");
    return join(dirname(realpathSync(first)), "Saved");
  }

  private async isSaved(path: string) {
    return under(path, await this.savedDir());
  }

  // ---- タグ (iib.db を読み取り専用で参照) ----

  private dbPath() {
    if (!this.opts.iibDb || !existsSync(this.opts.iibDb)) throw new ForgeError("IIB の DB (iib.db) が見つかりません。config.json の forgeDir を確認してください");
    return this.opts.iibDb;
  }

  /**
   * パス → カスタムタグ。読み直しは 1 秒ほどかかる (image_tag が 2,000 万行あり、tag_id の索引が無いので全走査) ので
   * - 別スレッドで読む (その間ほかの要求を止めないよう)
   * - 古くなったら手元の分をそのまま使い、裏で読み直す (ギャラリーを開くたびに 1 秒待たせないよう)
   * - SD-Ruiz から付け外ししたときは patchTags() で手元の分だけ直す
   * 使う前に ensureTags() を待つこと
   */
  private tags() {
    if (!this.tagCache) throw new ForgeError("タグをまだ読み込んでいません");
    return this.tagCache;
  }

  private async ensureTags() {
    if (!this.tagCache) await this.refreshTags();
    else if (Date.now() - this.tagCache.at > 60_000) this.refreshTags().catch(() => {});
  }

  private tagLoad: Promise<void> | null = null;
  /** 読み直しの途中に SD-Ruiz から付け外しした分 (読み終えたあとに当て直す) */
  private tagPatches: Parameters<Gallery["patchTags"]>[] = [];

  /** IIB の DB を読み直す (読み直し中に呼ばれたら、その読み直しを待つ) */
  refreshTags(): Promise<void> {
    return (this.tagLoad ??= (async () => {
      this.tagPatches = [];
      try {
        const { all, rows } = await readTags(this.dbPath());
        const byId = new Map(all.map((t) => [t.id, t]));
        const map = new Map<string, CustomTag[]>();
        for (const r of rows) {
          const k = key(r.path);
          map.set(k, [...(map.get(k) ?? []), byId.get(r.id)!]);
        }
        this.tagCache = { at: Date.now(), map, all };
        // 当て直しは applyPatch で (patchTags だと、読み直し中なので tagPatches に積み直して終わらなくなる)
        for (const p of this.tagPatches) this.applyPatch(...p);
        this.tagPatches = [];
      } finally {
        this.tagLoad = null;
      }
    })());
  }

  /** IIB に書き込んだ付け外しを手元の一覧にも反映する (読み直し中なら、読み終えたあとにも当て直す) */
  private patchTags(paths: string[], tagId: number, on: boolean) {
    if (this.tagLoad) this.tagPatches.push([paths, tagId, on]);
    this.applyPatch(paths, tagId, on);
  }

  private applyPatch(paths: string[], tagId: number, on: boolean) {
    const c = this.tagCache;
    const tag = c?.all.find((t) => t.id === tagId);
    if (!c || !tag) return;
    for (const p of paths) {
      const rest = (c.map.get(key(p)) ?? []).filter((t) => t.id !== tagId);
      c.map.set(key(p), on ? [...rest, tag] : rest);
    }
  }

  async customTags() {
    await this.ensureTags();
    return this.tags().all;
  }

  private savedTagStore: SavedTags | null = null;
  private async savedTags() {
    return (this.savedTagStore ??= new SavedTags(await this.savedDir()));
  }

  /** ファイルのタグ。出力フォルダのものは IIB、保管庫のものは保管庫の記録 (記録が無ければ Like) */
  tagsOf(path: string, saved = false): CustomTag[] {
    const all = this.tags().all;
    if (!saved) return this.tags().map.get(key(path)) ?? [];
    const ids = this.savedTagStore?.get(basename(path));
    if (!ids) return all.filter((t) => t.name === "like");
    return all.filter((t) => ids.includes(t.id));
  }

  // ---- 一覧 ----

  /** 出力フォルダの grid / 単体画像 (保管庫は含まない) */
  async files(kind: Kind) {
    const f = await this.getFolders();
    return this.scanner.scan(kind === "grid" ? f.grid : f.image);
  }

  /** 保管庫の中身を grid・単体画像・grid ごとの元画像に分ける */
  private async savedIndex() {
    const dir = await this.savedDir();
    await this.savedTags();
    const all = (await this.scanner.scan([dir])).map((f) => ({ ...f, saved: true }));
    const grids = all.filter((f) => isGridName(f.name));
    const images = all.filter((f) => !isGridName(f.name));
    const plain = (name: string) => name.replace(/^(images_)+/i, "");
    const byName = new Map(grids.map((g) => [key(plain(g.name)), g]));
    const children = new Map<string, GalleryFile[]>();
    const orphans: GalleryFile[] = [];
    for (const img of images) {
      // "<grid の名前>_<元の名前>"。古い Save には先頭に "images_" が付いたものもある
      const name = plain(img.name);
      let parent: GalleryFile | undefined;
      for (const m of name.matchAll(/\.(png|jpe?g|webp|avif)_/gi)) {
        parent = byName.get(key(name.slice(0, m.index + m[0].length - 1)));
        if (parent) break;
      }
      if (!parent) orphans.push(img);
      else children.set(key(parent.path), [...(children.get(key(parent.path)) ?? []), img]);
    }
    return { grids, images, orphans, children };
  }

  /** 一覧に出す全件 (出力フォルダ + 保管庫)。grid 表示では grid の無い単体画像 (バッチ 1 の生成など) も混ぜる */
  private async allFiles(kind: Kind): Promise<GalleryFile[]> {
    const s = await this.savedIndex();
    if (kind === "image") return [...(await this.files("image")), ...s.images].sort((a, b) => b.mtime - a.mtime);
    const asGrid = (f: GalleryFile) => ({ ...f, grid: true });
    const out = [...(await this.files("grid")).map(asGrid), ...(await this.outputMap()).orphans, ...s.grids.map(asGrid), ...s.orphans];
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  /**
   * 新しい順に 1 ページ分。tag: カスタムタグ ID か "none" (タグなし)。q: プロンプトの部分一致
   * cursor は「何件目から」
   */
  async list(opts: { kind: Kind; offset: number; limit: number; tag?: number | "none" | "any"; q?: string }) {
    const [all] = await Promise.all([this.allFiles(opts.kind), this.ensureTags()]);
    let files = all;
    const tagsOf = (f: GalleryFile) => this.tagsOf(f.path, f.saved);
    if (opts.tag === "none") files = files.filter((f) => tagsOf(f).length === 0);
    else if (opts.tag === "any") files = files.filter((f) => tagsOf(f).length > 0);
    else if (opts.tag !== undefined) files = files.filter((f) => tagsOf(f).some((t) => t.id === opts.tag));
    if (opts.q) {
      const q = opts.q.toLowerCase();
      const hits = await this.search(opts.kind, opts.q);
      const matched = await mapLimit(files, 16, async (f) => (f.saved ? (await this.savedText(f)).toLowerCase().includes(q) : hits.has(key(f.path))));
      files = files.filter((_, i) => matched[i]);
    }
    const page = files.slice(opts.offset, opts.offset + opts.limit);
    return {
      // grid には元画像も付けて返す (ビューアで grid → 元画像 → 次の grid … と送るため)
      files: await Promise.all(
        page.map(async (f) => ({ ...f, tags: tagsOf(f), ...(f.grid && { sources: (await this.sources(f.path)).map((x) => ({ ...x, tags: tagsOf(x) })) }) })),
      ),
      next: opts.offset + opts.limit < files.length ? opts.offset + opts.limit : null,
      total: files.length,
    };
  }

  /** 画像の生成情報 (保管庫の検索用。保管庫は IIB の索引に入っていないので自前で読む)。PNG は直接、それ以外は IIB から */
  private textCache = new Map<string, { mtime: number; text: string }>();
  private async savedText(f: GalleryFile) {
    const c = this.textCache.get(f.path);
    if (c?.mtime === f.mtime) return c.text;
    let text: string | null = null;
    try {
      if (/\.png$/i.test(f.name)) text = await pngParameters(f.path);
    } catch {
      /* 読めなければ IIB に頼る */
    }
    text ??= await this.geninfo(f.path).catch(() => "");
    this.textCache.set(f.path, { mtime: f.mtime, text });
    return text;
  }

  /** IIB の索引からプロンプトなどの部分一致で探す (該当パスの集合を返す) */
  private async search(kind: Kind, q: string) {
    const f = await this.getFolders();
    const folder_paths = kind === "grid" ? [...f.grid, ...f.image] : f.image;
    const hits = new Set<string>();
    let cursor = "";
    for (let i = 0; i < 20; i++) {
      const r = await this.post<{ files: { fullpath: string }[]; cursor: { has_next: boolean; next: string } }>("/db/search_by_substr", {
        surstr: q,
        cursor,
        folder_paths,
        size: 1000,
        path_only: false,
        media_type: "image",
      });
      for (const f of r.files) hits.add(key(f.fullpath));
      if (!r.cursor.has_next || r.cursor.next === cursor) break;
      cursor = r.cursor.next;
    }
    return hits;
  }

  // ---- grid と元画像 ----

  /**
   * 出力フォルダの grid ごとの元画像と、grid の無い単体画像 (バッチ 1 の生成)。フォルダが変わったときだけ作り直す
   * 生成 ID の付いた grid は同じ ID の画像 (strict と wide は同じ)。ID の無い古い grid は ID の無い画像の中から:
   * - wide: 「1 つ前の grid から、この grid までの間」かつ grid との時間差 2 分以内の画像 (整理で取りこぼさないよう広め)
   * - strict: wide のうち、最後の画像から Seed が 1 ずつ (または同じ値で) 続いている部分 (直前のバッチ 1 の画像を除く)
   */
  private async outputMap() {
    const grids = await this.files("grid");
    const images = await this.files("image");
    const sig = `${grids.length}:${grids[0]?.mtime}:${images.length}:${images[0]?.mtime}`;
    if (this.mapCache?.sig === sig) return this.mapCache;
    const strict = new Map<string, GalleryFile[]>();
    const wide = new Map<string, GalleryFile[]>();
    const gridOfImage = new Map<string, GalleryFile>();
    const used = new Set<string>();
    // 生成 ID の付いたものは ID で対応を取る (grid の無い ID の画像はバッチ 1 の生成)
    const byJob = new Map<string, GalleryFile[]>();
    for (const f of images) {
      const id = fileJobId(f.name);
      if (id) byJob.set(id, [...(byJob.get(id) ?? []), f]);
    }
    const legacyGrids: GalleryFile[] = [];
    for (const g of grids) {
      const id = fileJobId(g.name);
      if (!id) {
        legacyGrids.push(g);
        continue;
      }
      const run = byJob.get(id) ?? [];
      strict.set(key(g.path), run);
      wide.set(key(g.path), run);
      for (const f of run) {
        gridOfImage.set(key(f.path), g);
        used.add(key(f.path));
      }
    }
    const gridsAsc = [...legacyGrids].reverse();
    const imagesAsc = images.filter((f) => !fileJobId(f.name)).reverse();
    let j = 0;
    let prev = 0;
    for (const g of gridsAsc) {
      while (j < imagesAsc.length && imagesAsc[j].mtime <= prev) j++;
      const win: GalleryFile[] = [];
      for (let k = j; k < imagesAsc.length && imagesAsc[k].mtime <= g.mtime + 1000; k++) {
        if (g.mtime - imagesAsc[k].mtime <= sourceWindowMs) win.push(imagesAsc[k]);
      }
      const seeds = win.map((f) => fileSeed(f.name));
      let start = 0;
      if (win.length > 1 && seeds.every((s) => s !== null)) {
        start = win.length - 1;
        // 古いデータ形式対応: 名前の数字が Seed ではなく日時のもの ("00052-20260630093422.png") で、バッチ内で同じ値になる
        while (start > 0 && (seeds[start - 1] === seeds[start]! - 1 || seeds[start - 1] === seeds[start])) start--;
      }
      const run = win.slice(start);
      strict.set(key(g.path), run);
      wide.set(key(g.path), win);
      for (const f of win) gridOfImage.set(key(f.path), g);
      for (const f of run) used.add(key(f.path));
      prev = g.mtime;
    }
    const orphans = images.filter((f) => !used.has(key(f.path)));
    this.mapCache = { sig, strict, wide, gridOfImage, orphans };
    return this.mapCache;
  }

  /** grid の元画像 (wide: 整理のときは取りこぼさないよう広めに取る) */
  async sources(gridPath: string, wide = false): Promise<GalleryFile[]> {
    if (await this.isSaved(gridPath)) {
      if (!isGridName(basename(gridPath))) return [];
      return ((await this.savedIndex()).children.get(key(gridPath)) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    }
    if (!(await this.getFolders()).grid.some((r) => under(gridPath, r))) return [];
    const m = await this.outputMap();
    return [...((wide ? m.wide : m.strict).get(key(gridPath)) ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---- 詳細・タグ付け ----

  geninfo(path: string) {
    return this.request<string>(`/image_geninfo?path=${encodeURIComponent(path)}`).then((s) => s ?? "");
  }

  async info(path: string) {
    const [geninfo, sources] = await Promise.all([this.geninfo(path), this.sources(path), this.ensureTags()]);
    return { geninfo, tags: this.tagsOf(path, await this.isSaved(path)), sources };
  }

  /**
   * タグの付け外し。grid のときは元画像にも同じように付け外しする
   * - 出力フォルダのものにタグを付けると、grid と元画像を保管庫へ移す
   * - 保管庫のもののタグが全部外れたら、出力フォルダへ戻す
   * 付け外し後の状態 (移した先・タグ・元画像) を file で返す
   */
  async toggleTag(path: string, tagId: number) {
    await this.ensureTags();
    const saved = await this.isSaved(path);
    const paths = [path, ...(await this.sources(path)).map((s) => s.path)];
    const current = this.tagsOf(path, saved).map((t) => t.id);
    const on = !current.includes(tagId);
    const next = on ? [...current, tagId] : current.filter((id) => id !== tagId);
    let file: GalleryFile;
    if (saved) {
      if (next.length) {
        const store = await this.savedTags();
        for (const p of paths) store.set(basename(p), next);
        file = await this.fileAt(path, true);
      } else file = await this.unsave(path, paths);
    } else if (on) file = await this.save(path, paths, next);
    else {
      // 出力フォルダに残っている IIB のタグを外す (保管庫を使う前に付けた分)
      await this.post("/db/batch_update_image_tag", { img_paths: paths, action: "remove", tag_id: tagId });
      this.patchTags(paths, tagId, false);
      file = await this.fileAt(path, false);
    }
    return { on, count: paths.length, file };
  }

  // ---- 保管庫への出し入れ ----

  private relocate(moves: { from: string; to: string }[]) {
    for (const { from, to } of moves) {
      mkdirSync(dirname(to), { recursive: true });
      renameSync(from, to);
    }
    this.scanner.invalidate();
  }

  private async fileAt(path: string, saved: boolean): Promise<GalleryFile> {
    const s = statSync(path);
    const grid = saved ? isGridName(basename(path)) : (await this.getFolders()).grid.some((r) => under(path, r));
    const sources = grid ? (await this.sources(path)).map((x) => ({ ...x, tags: this.tagsOf(x.path, saved) })) : undefined;
    return { path, name: basename(path), mtime: s.mtimeMs, bytes: s.size, saved, grid, sources, tags: this.tagsOf(path, saved) };
  }

  /** 出力フォルダ → 保管庫。paths[0] が本体 (grid なら続きが元画像)。tagIds を保管庫側のタグとして記録する */
  private async save(path: string, paths: string[], tagIds: number[]) {
    const f = await this.getFolders();
    const dir = await this.savedDir();
    const root = [...f.grid, ...f.image].find((r) => under(path, r));
    if (!root) throw new ForgeError("出力フォルダの外の画像は保管できません");
    // "2026-10-01\grid-0020.jpg" → "2026-10-01_grid-0020.jpg"
    const main = freePath(dir, relative(root, path).replace(/[\\/]/g, "_"));
    const moves = [{ from: path, to: main }, ...paths.slice(1).map((p) => ({ from: p, to: freePath(dir, `${basename(main)}_${basename(p)}`) }))];
    this.relocate(moves);
    const store = await this.savedTags();
    for (const m of moves) store.set(basename(m.to), tagIds);
    return this.fileAt(main, true);
  }

  /** 保管庫 → 出力フォルダ (日付フォルダの中へ戻す) */
  private async unsave(path: string, paths: string[]) {
    const f = await this.getFolders();
    const grid = isGridName(basename(path));
    const root = grid ? f.grid[0] : f.image[0];
    if (!root) throw new ForgeError("戻し先の出力フォルダがありません");
    const place = (r: string, day: string | null, name: string) => {
      const d = day ? join(r, day) : r;
      mkdirSync(d, { recursive: true });
      return freePath(d, name);
    };
    const { day, rest } = splitDay(basename(path));
    const main = place(root, day, rest);
    const moves = [{ from: path, to: main }];
    for (const p of paths.slice(1)) {
      // "<grid の名前>_<元の名前>" → 元の名前
      const name = basename(p).replace(/^(images_)+/i, "");
      const parent = basename(path).replace(/^(images_)+/i, "") + "_";
      const orig = name.startsWith(parent) ? name.slice(parent.length) : name;
      moves.push({ from: p, to: place(f.image[0], day, orig) });
    }
    this.relocate(moves);
    const store = await this.savedTags();
    for (const m of moves) store.delete(basename(m.from));
    // 戻した先に IIB のタグが残っていれば外す (戻した途端にタグ付き扱いにならないように)
    for (const t of this.tags().all) {
      const hit = moves.map((m) => m.to).filter((p) => this.tagsOf(p).some((x) => x.id === t.id));
      if (!hit.length) continue;
      await this.post("/db/batch_update_image_tag", { img_paths: hit, action: "remove", tag_id: t.id }).catch(() => {});
      this.patchTags(hit, t.id, false);
    }
    return this.fileAt(main, false);
  }

  /** 出力フォルダで IIB のタグが付いているもの (保管庫を使う前に付けた分) */
  async taggedInOutput() {
    await this.refreshTags();
    const has = (f: GalleryFile) => this.tagsOf(f.path).length > 0;
    return { grids: (await this.files("grid")).filter(has), images: (await this.files("image")).filter(has) };
  }

  /** taggedInOutput() をタグごと保管庫へ移す (grid は元画像ごと) */
  async migrateTagged() {
    const { grids, images } = await this.taggedInOutput();
    const done = new Set<string>();
    let moved = 0;
    for (const g of grids) {
      const paths = [g.path, ...(await this.sources(g.path)).map((s) => s.path)];
      await this.save(g.path, paths, this.tagsOf(g.path).map((t) => t.id));
      paths.forEach((p) => done.add(key(p)));
      moved += paths.length;
    }
    for (const img of images) {
      if (done.has(key(img.path)) || !existsSync(img.path)) continue;
      await this.save(img.path, [img.path], this.tagsOf(img.path).map((t) => t.id));
      moved++;
    }
    return { moved };
  }

  /**
   * タグの付いた単体画像 (保管庫 + 出力フォルダで IIB のタグが付いたもの) のうち、生成情報が used に当てはまる枚数。
   * Checkpoint / LoRA を消す前の確認に使う。grid は元画像と重なるので数えない
   */
  async countTaggedUsing(used: (geninfo: string) => boolean) {
    const [s, out] = await Promise.all([this.savedIndex(), this.files("image"), this.ensureTags()]);
    const files = [...s.images, ...out.filter((f) => this.tagsOf(f.path).length > 0)];
    const hits = await mapLimit(files, 16, async (f) => used(await this.savedText(f)));
    return hits.filter(Boolean).length;
  }

  // ---- 削除・整理 (ゴミ箱フォルダへの移動) ----

  /** ゴミ箱フォルダ。設定が無ければ単体画像フォルダの実体の隣 (同じドライブなので移動は一瞬) */
  async trashDir() {
    if (this.opts.trashDir) return this.opts.trashDir;
    const first = (await this.getFolders()).image[0];
    if (!first) throw new ForgeError("ゴミ箱フォルダを決められません (config.json の trashDir を設定してください)");
    return join(dirname(realpathSync(first)), "SD-Ruiz-Trash");
  }

  private async moveToTrash(paths: string[], label: string) {
    const f = await this.getFolders();
    const saved = await this.savedDir();
    const roots = [...f.grid, ...f.image, saved];
    // 同じ秒に 2 回消しても別のバッチにする (戻すときにバッチの記録が混ざらないよう)
    const stamp = trashStamp();
    let dest = join(await this.trashDir(), `${stamp}-${label}`);
    for (let n = 2; existsSync(dest); n++) dest = join(await this.trashDir(), `${stamp}_${n}-${label}`);
    // 保管庫から出すとタグの記録が消えるので、元に戻すときのためにバッチの中に書いておく
    const store = await this.savedTags();
    const savedTags: Record<string, number[]> = {};
    for (const p of paths) {
      const ids = under(p, saved) ? store.get(basename(p)) : undefined;
      if (ids) savedTags[key(basename(p))] = ids;
    }
    let moved = 0;
    let bytes = 0;
    for (const p of paths) {
      const root = roots.find((r) => under(p, r));
      if (!root) continue; // 管理しているフォルダの外は触らない
      const to = join(dest, basename(root), relative(root, p));
      try {
        const size = statSync(p).size;
        mkdirSync(dirname(to), { recursive: true });
        renameSync(p, to);
        if (root === saved) store.delete(basename(p));
        moved++;
        bytes += size;
      } catch {
        /* 使用中などで動かせなかったものは残す */
      }
    }
    if (moved) await writeBatchRecord(dest, savedTags);
    this.scanner.invalidate();
    return { moved, bytes };
  }

  /** 1 枚 (grid なら元画像ごと) をゴミ箱へ */
  async remove(path: string) {
    const paths = [path, ...(await this.sources(path)).map((s) => s.path)];
    return this.moveToTrash(paths, "delete");
  }

  /**
   * 整理の対象: タグの付いていない grid と単体画像。ただし
   * - タグ付きの grid の元画像、タグ付きの単体画像を含む grid は残す
   * - keepSince より新しいもの (今日の分など) は残す
   */
  async cleanupTargets(keepSince: number) {
    await this.refreshTags();
    const grids = await this.files("grid");
    const images = await this.files("image");
    const map = await this.outputMap();
    const tagged = (f: GalleryFile) => this.tagsOf(f.path).length > 0;

    const keep = new Set<string>();
    for (const g of grids.filter(tagged)) {
      keep.add(key(g.path));
      for (const s of map.wide.get(key(g.path)) ?? []) keep.add(key(s.path));
    }
    for (const img of images.filter(tagged)) {
      keep.add(key(img.path));
      const g = map.gridOfImage.get(key(img.path));
      if (g) keep.add(key(g.path));
    }
    const target = (f: GalleryFile) => f.mtime < keepSince && !keep.has(key(f.path));
    const g = grids.filter(target);
    const i = images.filter(target);
    return { grids: g, images: i, bytes: [...g, ...i].reduce((s, f) => s + f.bytes, 0), keptGrids: grids.length - g.length, keptImages: images.length - i.length };
  }

  async cleanup(keepSince: number) {
    const t = await this.cleanupTargets(keepSince);
    return this.moveToTrash([...t.grids, ...t.images].map((f) => f.path), "cleanup");
  }

  /** ゴミ箱から戻す先 (出力フォルダと保管庫)。ゴミ箱の中では <フォルダの名前>/ の下にある */
  async trashRoots() {
    const f = await this.getFolders();
    return [...f.grid, ...f.image, await this.savedDir()];
  }

  /** ゴミ箱から画像を戻したあと: 保管庫へ戻したもののタグを書き戻し、一覧を読み直す */
  async restoredFromTrash(savedTags: Record<string, number[]>) {
    const store = await this.savedTags();
    for (const [name, ids] of Object.entries(savedTags)) store.set(name, ids);
    this.scanner.invalidate();
  }

  /** サムネイル / 元画像をそのまま流す */
  fetchImage(path: string, mtime: string, thumb: boolean) {
    const q = `path=${encodeURIComponent(path)}&t=${encodeURIComponent(mtime)}`;
    return fetch(`${this.iib}${thumb ? `/image-thumbnail?${q}&size=512x512` : `/file?${q}`}`);
  }
}
