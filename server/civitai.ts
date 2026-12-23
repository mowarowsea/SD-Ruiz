// Civitai の公開 API。ブラウザ (下部ナビの「Civitai」) 用のモデル検索・投稿の一覧と、
// 推奨設定 (recommend.ts) と共通の呼び出し・生成情報の読み取り。画像は中継せず、画面が Civitai の CDN から直接読む

import { type Block, htmlToBlocks } from "./description.js";

export class CivitaiError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`Civitai ${status}: ${url}`);
  }
}

/** ブラウザから Civitai に聞けなかったとき (502 で返す) */
export class CivitaiUnavailable extends Error {}

const ua = { "user-agent": "SD-Ruiz (personal txt2img frontend)" };
const base = "https://civitai.com/api/v1";

export async function civitai(url: string) {
  const res = await fetch(url, { headers: ua, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new CivitaiError(res.status, url);
  return (await res.json()) as Record<string, any>;
}

export const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** 作例。作者のもの (生成情報の無いものも) と、足りなければほかの人の投稿 (生成情報のあるものだけ) */
export interface Sample {
  url: string;
  width: number;
  height: number;
  /** 0〜: 1 PG, 2 PG-13, 4 R, 8 X, 16 XXX */
  nsfwLevel: number;
  prompt: string;
  negative: string;
  steps: number | null;
  cfg: number | null;
  sampler: string | null;
  scheduler: string | null;
  seed: number | null;
  clipSkip: number | null;
  /** 手元に保存した画像 ("{versionId}/{取った日時}/{n}"。前の作りでは "{versionId}/{n}"。保存できていなければ無い) */
  file?: string;
  /** 生成情報が無い (見るだけ) */
  noInfo?: true;
  /** ほかの人の投稿なら投稿者 (作者の作例には無い) */
  by?: string;
  /** 必ず取る投稿者 (pinnedCivitaiUsers) の投稿 */
  pinned?: true;
}

/** /api/v1/images の nsfwLevel は文字 (None / Soft / Mature / X) */
const nsfwLevels: Record<string, number> = { None: 1, Soft: 2, Mature: 4, X: 8 };

/** 生成情報が無ければ noInfo にする (見るだけ)。画像でないもの (動画) は null */
export function toSample(img: Record<string, any>): Sample | null {
  if (img.type !== "image") return null;
  const common = {
    url: String(img.url),
    width: Number(img.width) || 0,
    height: Number(img.height) || 0,
    nsfwLevel: typeof img.nsfwLevel === "string" ? (nsfwLevels[img.nsfwLevel] ?? 0) : Number(img.nsfwLevel) || 0,
  };
  const m = img.meta as Record<string, unknown> | null;
  if (!m || typeof m.prompt !== "string" || m.prompt.length < 10)
    return { ...common, prompt: "", negative: "", steps: null, cfg: null, sampler: null, scheduler: null, seed: null, clipSkip: null, noInfo: true };
  return {
    ...common,
    prompt: m.prompt,
    negative: typeof m.negativePrompt === "string" ? m.negativePrompt : "",
    steps: num(m.steps),
    cfg: num(m.cfgScale),
    sampler: typeof m.sampler === "string" ? m.sampler : null,
    scheduler: typeof m["Schedule type"] === "string" ? (m["Schedule type"] as string) : null,
    seed: num(m.seed),
    clipSkip: num(m.clipSkip),
  };
}

// ---- ブラウザ ----

/** 投稿された画像 */
export interface Post extends Sample {
  id: number;
  /** プロンプトの <lora:名前> → ファイルのハッシュ。名前は投稿者のファイル名なので、手元のものとはハッシュで突き合わせる */
  loraHashes: Record<string, string>;
  /** Civitai の上で生成したもの: LoRA はプロンプトに書かれず、ここにバージョンの ID で入っている */
  loraVersions: { versionId: number; weight: number }[];
  /** 一発出しではない仕上げ ("Hires fix" / "ADetailer")。同じ設定でも同じ絵にはならない */
  extras: string[];
}

export interface BrowseVersion {
  id: number;
  name: string;
  base: string | null;
  trainedWords: string[];
  /** 有料の間だけ入る。until はアーリーアクセスの終わる時刻 (null は、待っても無料にならない) */
  paid: { until: string | null } | null;
}

export interface BrowseModel {
  id: number;
  name: string;
  type: string;
  creator: string | null;
  downloads: number;
  likes: number;
  /** 一覧に出す画像。safe は R18 でないもの (無ければ null) */
  cover: { url: string; nsfwLevel: number } | null;
  safeCover: { url: string; nsfwLevel: number } | null;
  versions: BrowseVersion[];
}

export interface Found {
  modelId: number;
  versionId: number;
  name: string;
}

export function toPost(img: Record<string, any>): Post | null {
  const s = toSample(img);
  if (!s) return null;
  const m = (img.meta ?? {}) as Record<string, any>;
  const loraHashes: Record<string, string> = {};
  for (const r of Array.isArray(m.resources) ? m.resources : []) if (r?.type === "lora" && r.name && r.hash) loraHashes[String(r.name)] = String(r.hash);
  for (const [k, v] of Object.entries(m.hashes ?? {})) if (k.startsWith("lora:") && typeof v === "string" && v) loraHashes[k.slice(5)] = v;
  const loraVersions = (Array.isArray(m.civitaiResources) ? m.civitaiResources : [])
    .filter((r) => /^(lora|locon|lycoris|dora)$/i.test(String(r?.type)) && Number(r.modelVersionId) > 0)
    .map((r) => ({ versionId: Number(r.modelVersionId), weight: num(r.weight) ?? 1 }));
  const keys = Object.keys(m);
  const extras = [keys.some((k) => /^hires/i.test(k)) && "Hires fix", keys.some((k) => /^adetailer/i.test(k)) && "ADetailer"].filter((x): x is string => !!x);
  return { ...s, id: Number(img.id), ...(typeof img.username === "string" ? { by: img.username } : {}), loraHashes, loraVersions, extras };
}

/** 一覧の availability はアーリーアクセス中でも "Public" なので使えない */
function toPaid(p: Record<string, any> | null | undefined): BrowseVersion["paid"] {
  if (p?.permanent === true) return { until: null };
  return typeof p?.endsAt === "string" && !Number.isNaN(Date.parse(p.endsAt)) ? { until: p.endsAt } : null;
}

export function toModel(m: Record<string, any>): BrowseModel {
  const versions = (m.modelVersions ?? []) as Record<string, any>[];
  const images = versions.flatMap((v) => (v.images ?? []) as Record<string, any>[]);
  // 動画だけのモデルもある (CDN が 1 コマ目の静止画を返せる) ので、画像を優先するだけにする
  const ordered = [...images.filter((i) => i.type === "image"), ...images.filter((i) => i.type !== "image")].map((i) => ({ url: String(i.url), nsfwLevel: Number(i.nsfwLevel) || 0 }));
  return {
    id: Number(m.id),
    name: String(m.name),
    type: String(m.type),
    creator: m.creator?.username ?? null,
    downloads: Number(m.stats?.downloadCount) || 0,
    likes: Number(m.stats?.thumbsUpCount) || 0,
    cover: ordered[0] ?? null,
    safeCover: ordered.find((i) => i.nsfwLevel < 4) ?? null,
    versions: versions.map((v) => ({
      id: Number(v.id),
      name: String(v.name),
      base: v.baseModel ?? null,
      trainedWords: Array.isArray(v.trainedWords) ? v.trainedWords.filter((w: unknown): w is string => typeof w === "string" && !!w.trim()) : [],
      paid: toPaid(v.paidAccess),
    })),
  };
}

export interface ModelQuery {
  q?: string;
  type?: string;
  base?: string;
  sort?: string;
  period?: string;
  cursor?: string;
}

const modelTypes: Record<string, string[]> = { checkpoint: ["Checkpoint"], lora: ["LORA", "LoCon", "DoRA"] };
const cacheMs = 5 * 60_000;
const cacheMax = 200;

export class CivitaiBrowser {
  /** 同じ一覧を開き直したときに待たないよう、答えを少しの間覚えておく */
  private cache = new Map<string, { at: number; body: Promise<Record<string, any>> }>();

  private get(url: string) {
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.at < cacheMs) return hit.body;
    const body = civitai(url);
    this.cache.delete(url);
    this.cache.set(url, { at: Date.now(), body });
    if (this.cache.size > cacheMax) this.cache.delete(this.cache.keys().next().value!);
    // 失敗は覚えない
    body.catch(() => this.cache.get(url)?.body === body && this.cache.delete(url));
    return body;
  }

  private async ask(url: string) {
    try {
      return await this.get(url);
    } catch (e) {
      if (e instanceof CivitaiError)
        throw new CivitaiUnavailable(e.status === 429 ? "Civitai に続けて聞きすぎました。少し待ってからやり直してください" : `Civitai がエラーを返しました (${e.status})`);
      throw new CivitaiUnavailable("Civitai につながりませんでした");
    }
  }

  async models(o: ModelQuery): Promise<{ items: BrowseModel[]; next: string | null }> {
    const p = new URLSearchParams({ limit: "24", nsfw: "true", sort: o.sort || "Most Downloaded", period: o.period || "Month" });
    for (const t of modelTypes[o.type ?? ""] ?? modelTypes.checkpoint) p.append("types", t);
    if (o.base) p.set("baseModels", o.base);
    if (o.q) p.set("query", o.q);
    if (o.cursor) p.set("cursor", o.cursor);
    const r = await this.ask(`${base}/models?${p}`);
    return { items: ((r.items ?? []) as Record<string, any>[]).map(toModel).filter((m) => m.versions.length), next: nextCursor(r) };
  }

  /** modelId= で引くと生成情報が返らないので、必ずバージョンで引く */
  async posts(versionId: number, sort?: string, cursor?: string): Promise<{ items: Post[]; next: string | null }> {
    const p = new URLSearchParams({ modelVersionId: String(versionId), limit: "50", withMeta: "true", nsfw: "X", sort: sort || "Most Reactions" });
    if (cursor) p.set("cursor", cursor);
    const r = await this.ask(`${base}/images?${p}`);
    return { items: ((r.items ?? []) as Record<string, any>[]).map(toPost).filter((x): x is Post => !!x), next: nextCursor(r) };
  }

  /** モデルの説明と、そのバージョンの説明 (無ければ空) */
  async description(modelId: number, versionId: number): Promise<{ model: Block[]; version: Block[] }> {
    const m = await this.ask(`${base}/models/${modelId}`);
    const v = ((m.modelVersions ?? []) as Record<string, any>[]).find((x) => Number(x.id) === versionId);
    return { model: htmlToBlocks(String(m.description ?? "")), version: htmlToBlocks(String(v?.description ?? "")) };
  }

  /** ハッシュかバージョンの ID から、どのモデルかを調べる。Civitai に無ければ null */
  async find(by: { hash: string } | { versionId: number }): Promise<Found | null> {
    try {
      const v = await this.get("hash" in by ? `${base}/model-versions/by-hash/${encodeURIComponent(by.hash)}` : `${base}/model-versions/${by.versionId}`);
      return { modelId: Number(v.modelId), versionId: Number(v.id), name: [v.model?.name, v.name].filter(Boolean).join(" ") };
    } catch (e) {
      if (e instanceof CivitaiError && e.status === 404) return null;
      throw new CivitaiUnavailable("Civitai で LoRA を探せませんでした");
    }
  }
}

const nextCursor = (r: Record<string, any>) => (r.metadata?.nextCursor === undefined || r.metadata.nextCursor === null ? null : String(r.metadata.nextCursor));
