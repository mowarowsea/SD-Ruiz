// Civitai の投稿のプロンプトを、手元の LoRA に合わせて書き換える

import type { CivitaiFound, CivitaiPaid, CivitaiPost, DescriptionBlock, OwnedModels } from "./api";
import { addLora, findLoras, removeLora, setLoraWeight } from "./prompt/lora";

/** 手元に無い LoRA。found は Civitai でどのモデルか分かったもの */
export interface MissingLora {
  name: string;
  found: CivitaiFound | null;
}

export interface ResolvedPrompt {
  prompt: string;
  /** 手元の名前に直した LoRA */
  renamed: { from: string; to: string }[];
  /** 手元に無いので外した LoRA */
  missing: MissingLora[];
}

/** LoRA を調べるときの鍵 (ハッシュかバージョンの ID) */
export const hashKey = (hash: string) => `h:${hash.toLowerCase()}`;
export const versionKey = (id: number) => `v:${id}`;

/** ファイル名の細かい違い (大文字小文字・区切り) は同じものとみなす */
const norm = (s: string) => s.toLowerCase().replace(/[\s_\-.]+/g, "");

function ownedByName(owned: OwnedModels, name: string) {
  const exact = owned.loras.find((l) => l.id === name || l.alias === name);
  if (exact) return exact.id;
  // ゆるく比べて 2 つ以上に当たるなら、どちらか分からないので使わない
  const loose = owned.loras.filter((l) => norm(l.id) === norm(name) || norm(l.alias) === norm(name));
  return loose.length === 1 ? loose[0].id : null;
}

const ownedByVersion = (owned: OwnedModels, versionId: number) => owned.loras.find((l) => l.versionId === versionId)?.id ?? null;

/** 名前とバージョンの ID だけでは手元にあるか決まらず、Civitai に聞くもの */
export function lookupsFor(post: CivitaiPost, owned: OwnedModels) {
  const hashes = findLoras(post.prompt)
    .filter((u) => !ownedByName(owned, u.name))
    .flatMap((u) => post.loraHashes[u.name] ?? []);
  const versions = post.loraVersions.map((v) => v.versionId).filter((id) => !ownedByVersion(owned, id));
  return { hashes: [...new Set(hashes)], versions: [...new Set(versions)] };
}

/**
 * プロンプトの <lora:名前> は投稿者のファイル名なので、手元の名前に直す。手元に無いものは外す
 * (Forge は知らない LoRA を黙って無視するので、残すと効いていないことに気づけない)。
 * Civitai の上で生成した投稿はプロンプトに LoRA が書かれていないので、手元にあれば末尾に足す。
 */
export function resolveLoras(post: CivitaiPost, owned: OwnedModels, found: ReadonlyMap<string, CivitaiFound | null>): ResolvedPrompt {
  let prompt = post.prompt;
  const renamed: ResolvedPrompt["renamed"] = [];
  const missing: MissingLora[] = [];
  // 後ろから書き換える (前の位置がずれないよう)
  for (const use of findLoras(prompt).reverse()) {
    const hash = post.loraHashes[use.name];
    const hit = hash ? (found.get(hashKey(hash)) ?? null) : null;
    const mine = ownedByName(owned, use.name) ?? (hit && ownedByVersion(owned, hit.versionId));
    if (!mine) {
      prompt = removeLora(prompt, use);
      if (!missing.some((m) => m.name === use.name)) missing.unshift({ name: use.name, found: hit });
    } else if (mine !== use.name) {
      prompt = setLoraWeight(prompt, { ...use, name: mine }, use.weight);
      if (!renamed.some((r) => r.from === use.name)) renamed.unshift({ from: use.name, to: mine });
    }
  }
  for (const v of post.loraVersions) {
    const mine = ownedByVersion(owned, v.versionId);
    const hit = found.get(versionKey(v.versionId)) ?? null;
    if (mine) {
      if (!findLoras(prompt).some((u) => u.name === mine)) prompt = addLora(prompt, mine, v.weight);
    } else if (!missing.some((m) => m.found?.versionId === v.versionId)) missing.push({ name: hit?.name ?? `バージョン ${v.versionId}`, found: hit });
  }
  return { prompt, renamed, missing };
}

/** PowerDowner などに渡すページの URL */
export const civitaiPageUrl = (modelId: number, versionId: number) => `https://civitai.com/models/${modelId}?modelVersionId=${versionId}`;

/** 説明文を、1 回で和訳を頼む大きさに分ける (Groq の無料枠は回数も 1 分あたりの量も限られる)。なるべく見出しの前で切る */
export function chunkBlocks(blocks: DescriptionBlock[], max = 3000): DescriptionBlock[][] {
  const out: DescriptionBlock[][] = [];
  let size = 0;
  for (const b of blocks) {
    if (!out.length || size + b.text.length > max || (b.kind === "h" && size > max / 2)) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1].push(b);
    size += b.text.length;
  }
  return out;
}

/** "アーリーアクセス 12/30 まで" / "有料"。期限を過ぎたら null (読み込んだままの一覧でも消えるよう、いまの時刻と比べる)。time は時刻も付ける */
export function paidLabel(paid: CivitaiPaid | null, now: number, time = false) {
  if (!paid) return null;
  if (!paid.until) return "有料";
  const d = new Date(paid.until);
  if (d.getTime() <= now) return null;
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = d.toDateString() === new Date(now).toDateString();
  return `アーリーアクセス ${today ? `今日 ${hm}` : `${d.getMonth() + 1}/${d.getDate()}${time ? ` ${hm}` : ""}`} まで`;
}

/** 1664948 → "1.7M" */
export function shortCount(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
}
