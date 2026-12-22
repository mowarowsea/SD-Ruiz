// BFF の本体: Fastify のルートを組み立てる。index.ts が設定を読んでここに渡し、待ち受けを始める
// (テストでは Forge の代わりに fetch をスタブし、ファイルを使うものは一時フォルダを渡して inject で叩く)

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyCompress from "@fastify/compress";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyServerOptions } from "fastify";
import sharp from "sharp";
import { archOf, builtinBaseSettings, familyOf } from "./base.js";
import { CivitaiBrowser, CivitaiUnavailable } from "./civitai.js";
import type { Config } from "./config.js";
import { TagDictionary, tagJaPath } from "./dictionary.js";
import { analyze, currentWarnings, exitedSinceLastStart, windowsInfo } from "./forge-doctor.js";
import { ForgeClient, ForgeError } from "./forge.js";
import { Gallery, type Kind } from "./gallery.js";
import { type GenerateParams, type Job, JobBusyError, JobManager } from "./jobs.js";
import { Launcher } from "./launcher.js";
import { SidecarCache, thumbnail } from "./library.js";
import { precheck, type PrecheckDeps } from "./precheck.js";
import { type ModelParams, PrefsStore } from "./prefs.js";
import { RecommendStore, sampleImagePath } from "./recommend.js";
import { APG_CFG, dmd2Presets } from "./speed.js";
import { TranslateError, Translator } from "./translate.js";
import { commonDir, moveModelToTrash, Trash, TrashError } from "./trash.js";
import { WildcardPreview, Wildcards } from "./wildcards.js";

/** ルートが使う部品。テストでは中身を差し替える */
export interface AppDeps {
  forge: ForgeClient;
  jobs: JobManager;
  prefs: PrefsStore;
  recommend: Pick<RecommendStore, "ensure" | "view" | "refresh" | "idsOf">;
  civitai: CivitaiBrowser;
  translator: Pick<Translator, "available" | "translate">;
  gallery: Gallery;
  tags: TagDictionary;
  wildcards: Wildcards;
  launcher: Launcher;
  /** ゴミ箱の中身。モデルを戻す先の推定に Forge の一覧を使うので、作るのは createApp の中 (差し替えたいときだけ渡す) */
  trash?: Trash;
}

/** 設定から本番の部品を作る */
export function defaultDeps(cfg: Config): AppDeps {
  const forge = new ForgeClient(cfg.forgeUrl);
  const gallery = new Gallery(cfg.forgeUrl, {
    gridFolders: cfg.gridFolders,
    imageFolders: cfg.imageFolders,
    iibDb: cfg.forgeDir && join(cfg.forgeDir, "extensions/sd-webui-infinite-image-browsing/iib.db"),
    trashDir: cfg.trashDir,
    savedDir: cfg.savedDir,
  });
  return {
    forge,
    jobs: new JobManager(forge, cfg.dmd2Lora),
    prefs: new PrefsStore(),
    recommend: new RecommendStore({ apiKey: cfg.groqApiKey, model: cfg.groqModel }, cfg.pinnedCivitaiUsers),
    civitai: new CivitaiBrowser(),
    translator: new Translator({ apiKey: cfg.groqApiKey, model: cfg.groqModel }, fileURLToPath(new URL("../cache/translations.json", import.meta.url))),
    gallery,
    tags: new TagDictionary(cfg.forgeDir && join(cfg.forgeDir, "extensions/a1111-sd-webui-tagcomplete/tags"), cfg.tagFile, cfg.translationFiles, undefined, tagJaPath),
    wildcards: new Wildcards(cfg.forgeDir && join(cfg.forgeDir, "extensions/sd-dynamic-prompts/wildcards"), () => gallery.trashDir()),
    launcher: new Launcher(cfg.launcherUrl?.replace(/\/+$/, "") ?? null, cfg.launcherServiceId),
  };
}

export interface AppOptions {
  logger?: FastifyServerOptions["logger"];
  /** ビルド済みフロント (web/dist) の場所。無ければ API だけ */
  dist?: string | null;
}

export async function createApp(cfg: Config, deps: AppDeps, opts: AppOptions = {}) {
  const { forge, jobs, prefs, recommend, civitai, translator, gallery, tags, wildcards, launcher } = deps;
  const server = Fastify({ logger: opts.logger ?? { level: "info" }, bodyLimit: 1024 * 1024 });

  // Tailscale 越しのスマホ向けに JS やタグ候補を圧縮して返す (画像は対象外)
  await server.register(fastifyCompress, { threshold: 1024, customTypes: /^(text\/|application\/(json|javascript))/ });

  server.setErrorHandler((err, _req, reply) => {
    if (err instanceof ForgeError) return reply.code(502).send({ error: err.message });
    if (err instanceof CivitaiUnavailable || err instanceof TranslateError) return reply.code(502).send({ error: err.message });
    if (err instanceof JobBusyError) return reply.code(409).send({ error: err.message });
    if (err instanceof TrashError) return reply.code(err.statusCode).send({ error: err.message });
    // バリデーションエラーや不正な JSON など、Fastify が 4xx と判定したもの
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
    server.log.error(err);
    return reply.code(500).send({ error: "内部エラー" });
  });

  // LocalLauncher のヘルスチェック用。SD-Ruiz 自体が動いていれば 200 (Forge の状態は body で返す)
  server.get("/api/health", async () => {
    const status = await forge.status();
    return { ok: true, forge: status, starting: await isStarting(status.online), launcher: !!launcher.baseUrl };
  });

  // ---- Forge の起動と診断 ----

  // 起動を頼んでから応答するまで 1〜2 分かかる。その間に二重に起動しないよう覚えておく
  let startRequestedAt = 0;
  const startTimeout = 4 * 60_000;

  /** 起動を頼んで、まだ応答も終了もしていない。起動中に落ちたらログの pause で気づいて解除する */
  async function isStarting(online: boolean) {
    if (online) startRequestedAt = 0;
    if (Date.now() - startRequestedAt >= startTimeout) return false;
    if (exitedSinceLastStart(await launcher.log(200).catch(() => ""))) startRequestedAt = 0;
    return startRequestedAt !== 0;
  }

  server.post("/api/forge/start", async (_req, reply) => {
    const { online } = await forge.status();
    if (online) return reply.code(409).send({ error: "Forge はもう動いています" });
    if (await isStarting(online)) return reply.code(409).send({ error: "起動中です。少し待ってください" });
    const r = await launcher.start();
    startRequestedAt = Date.now();
    return r;
  });

  server.post("/api/forge/restart", async (_req, reply) => {
    if (jobs.current?.status === "running") return reply.code(409).send({ error: "生成中です。終わってから再起動してください" });
    const r = await launcher.restart();
    startRequestedAt = Date.now();
    return r;
  });

  // LocalLauncher のログを起動ごとに分け、どう終わったか・原因の見当を返す
  server.get("/api/forge/diagnose", async () => {
    const [status, log, win] = await Promise.all([forge.status(), launcher.log().catch((e: Error) => e), windowsInfo(Number(new URL(cfg.forgeUrl).port || 80))]);
    return {
      status,
      logError: log instanceof Error ? log.message : null,
      sessions: log instanceof Error ? [] : analyze(log, status.online, win.events),
      memory: win.memory,
      warnings: currentWarnings(win.memory),
    };
  });

  // Checkpoint / LoRA の実ファイルの場所 (サムネイルを引くのに使う)。一覧を取るたびに更新する
  const checkpointPaths = new Map<string, string>();
  const loraPaths = new Map<string, string>();
  let loraAliases = new Map<string, string>();
  const sidecars = new SidecarCache();

  async function fetchModels() {
    const models = await forge.models();
    checkpointPaths.clear();
    for (const m of models) checkpointPaths.set(m.title, m.filename);
    return models;
  }

  async function fetchLoras() {
    const loras = await forge.loras();
    loraPaths.clear();
    for (const l of loras) loraPaths.set(l.name, l.path);
    return loras;
  }

  /** 記録の無い古いモデルをゴミ箱から戻す先: Forge の一覧のモデルに共通のフォルダ */
  async function modelRoot(kind: "checkpoint" | "lora") {
    const paths = kind === "checkpoint" ? checkpointPaths : loraPaths;
    if (!paths.size) await (kind === "checkpoint" ? fetchModels() : fetchLoras());
    return commonDir([...paths.values()]);
  }

  const trash =
    deps.trash ??
    new Trash({
      dir: () => gallery.trashDir(),
      imageRoots: () => gallery.trashRoots(),
      savedDir: () => gallery.savedDir(),
      imagesRestored: (tags) => gallery.restoredFromTrash(tags),
      modelRoot,
      wildcardDir: wildcards.dir,
    });

  // 生成画面の選択肢 (Checkpoint / Sampler / Scheduler) をまとめて返す
  server.get("/api/meta", async () => {
    sidecars.clear();
    const [models, current, samplers, schedulers] = await Promise.all([fetchModels(), forge.currentCheckpoint(), forge.samplers(), forge.schedulers()]);
    // まだ推奨設定を取っていないモデルがあれば、裏で取りにいく
    recommend.ensure(
      models.map((m) => ({ file: m.filename, civitai: sidecars.get(m.filename).civitai })),
      { samplers: samplers.map((s) => s.name), schedulers: schedulers.map((s) => ({ name: s.name, label: s.label })) },
    );
    return {
      current,
      models: models.map((m) => {
        const sc = sidecars.get(m.filename);
        const family = familyOf(sc.base);
        return { title: m.title, name: m.model_name, base: sc.base, family, arch: archOf(family), preview: !!sc.preview, mtime: sc.mtime };
      }),
      samplers: samplers.map((s) => s.name),
      schedulers: schedulers.map((s) => ({ name: s.name, label: s.label })),
      dmd2: { lora: cfg.dmd2Lora, presets: dmd2Presets },
      apgCfg: APG_CFG,
    };
  });

  // モデルの推奨設定と作例 (status は RecommendStore.view)
  // Checkpoint は /api/meta で裏でまとめて取る。LoRA は数が多いので、開いたときにだけ取る。
  // どちらも開いたものは取得の列の先頭に入れる (Checkpoint もまとめて積んだ分の後ろで待たないよう)
  async function modelRef(id: string, kind: string | undefined) {
    const lora = kind === "lora";
    const paths = lora ? loraPaths : checkpointPaths;
    if (!paths.has(id)) await (lora ? fetchLoras() : fetchModels());
    const file = paths.get(id);
    return file ? { file, civitai: sidecars.get(file).civitai } : null;
  }

  server.get<{ Querystring: { id?: string; kind?: string } }>("/api/recommend", async (req) => {
    const ref = await modelRef(req.query.id ?? "", req.query.kind);
    if (ref) recommend.ensure([ref], null, true);
    return ref ? recommend.view(ref) : { status: "none", url: null, entry: null };
  });

  server.post<{ Body: { id?: string; kind?: string } }>("/api/recommend/refresh", async (req) => {
    const ref = await modelRef(req.body.id ?? "", req.body.kind);
    if (!ref) return { status: "none", url: null, entry: null };
    const [samplers, schedulers] = await Promise.all([forge.samplers(), forge.schedulers()]);
    recommend.refresh(ref, { samplers: samplers.map((s) => s.name), schedulers: schedulers.map((s) => ({ name: s.name, label: s.label })) });
    return recommend.view(ref);
  });

  // 保存した作例の画像 (前の作りの "{versionId}/{n}" は取り直すと同じ名前で中身が変わるので、キャッシュは短め)
  server.get<{ Querystring: { f?: string; size?: string } }>("/api/recommend/image", async (req, reply) => {
    const file = sampleImagePath(req.query.f ?? "", req.query.size === "thumb" ? "thumb" : "full");
    if (!file || !existsSync(file)) return reply.code(404).send({ error: "not found" });
    return reply.type("image/webp").header("cache-control", "private, max-age=3600").send(await readFile(file));
  });

  // ---- Civitai ブラウザ ----

  server.get<{ Querystring: { q?: string; type?: string; base?: string; sort?: string; period?: string; cursor?: string } }>("/api/civitai/models", async (req) => civitai.models(req.query));

  server.get<{ Querystring: { version: number; sort?: string; cursor?: string } }>(
    "/api/civitai/posts",
    { schema: { querystring: { type: "object", required: ["version"], properties: { version: { type: "integer", minimum: 1 }, sort: { type: "string" }, cursor: { type: "string" } } } } },
    async (req) => civitai.posts(req.query.version, req.query.sort, req.query.cursor),
  );

  server.get<{ Querystring: { model: number; version: number } }>(
    "/api/civitai/description",
    { schema: { querystring: { type: "object", required: ["model", "version"], properties: { model: { type: "integer", minimum: 1 }, version: { type: "integer", minimum: 1 } } } } },
    async (req) => ({ ...(await civitai.description(req.query.model, req.query.version)), translatable: translator.available }),
  );

  // 説明文は長いと 3 万字あるので、画面が見えているところだけ少しずつ頼む
  server.post<{ Body: { texts: string[] } }>(
    "/api/translate",
    { schema: { body: { type: "object", required: ["texts"], properties: { texts: { type: "array", minItems: 1, maxItems: 200, items: { type: "string", maxLength: 20_000 } } } } } },
    async (req) => ({ texts: await translator.translate(req.body.texts) }),
  );

  // 投稿の LoRA がどのモデルか (投稿者のファイル名からは分からないので、ハッシュかバージョンの ID で引く)
  server.get<{ Querystring: { hash?: string; version?: number } }>(
    "/api/civitai/find",
    { schema: { querystring: { type: "object", properties: { hash: { type: "string", pattern: "^[0-9a-fA-F]{8,64}$" }, version: { type: "integer", minimum: 1 } } } } },
    async (req, reply) => {
      const { hash, version } = req.query;
      if (!hash && !version) return reply.code(400).send({ error: "hash か version が要ります" });
      return { found: await civitai.find(hash ? { hash } : { versionId: version! }) };
    },
  );

  // 手元にあるモデル。Forge が止まっていて一度も一覧を読めていなければ known: false (持っていないのと区別する)
  server.get("/api/civitai/owned", async () => {
    const [checkpoints, loras] = await Promise.all([
      fetchModels().then(
        () => true,
        () => checkpointPaths.size > 0,
      ),
      fetchLoras().then(
        (ls) => (loraAliases = new Map(ls.map((l) => [l.name, l.alias]))),
        () => loraPaths.size > 0,
      ),
    ]);
    const list = (paths: Map<string, string>) => [...paths].map(([id, file]) => ({ id, ...(recommend.idsOf({ file, civitai: sidecars.get(file).civitai }) ?? { modelId: null, versionId: null }) }));
    return { known: !!checkpoints && !!loras, checkpoints: list(checkpointPaths), loras: list(loraPaths).map((l) => ({ ...l, alias: loraAliases.get(l.id) ?? l.id })) };
  });

  // プロンプト補完: タグは件数が多いのでサーバー側で検索する
  server.get<{ Querystring: { q?: string; limit?: string } }>("/api/tags", async (req) => ({
    tags: tags.search(req.query.q ?? "", Math.min(Number(req.query.limit) || 20, 50)),
  }));

  // プロンプトに書いた語の訳 (補完の窓で範囲選択したときに出す)
  server.post<{ Body: { names?: string[] } }>("/api/tags/lookup", async (req) => ({ tags: tags.lookup((req.body.names ?? []).slice(0, 200)) }));

  // 訳の一覧と編集 (自分で直した訳は data/translations.csv)
  server.get<{ Querystring: { q?: string; edited?: string } }>("/api/tags/translations", async (req) => ({
    tags: tags.translations(req.query.q ?? "", req.query.edited === "1"),
    total: tags.translationCount,
  }));
  server.put<{ Body: { name?: string; text?: string } }>("/api/tags/translation", async (req) => ({ tag: tags.setTranslation(req.body.name ?? "", req.body.text ?? "") }));

  // トークン数を数えるための CLIP の BPE (SDXL の CLIP-L と同じもの)。数えるのはフロント側
  const mergesFile = cfg.forgeDir && join(cfg.forgeDir, "backend/huggingface/stabilityai/stable-diffusion-xl-base-1.0/tokenizer/merges.txt");
  server.get("/api/tokenizer/merges", async (_req, reply) => {
    if (!mergesFile || !existsSync(mergesFile)) return reply.code(404).send({ error: "CLIP の merges.txt が見つかりません" });
    return reply.type("text/plain; charset=utf-8").header("cache-control", "max-age=86400").send(await readFile(mergesFile, "utf8"));
  });

  // ワイルドカードと LoRA は数が少ないので一覧を返してフロントで絞り込む
  server.get("/api/wildcards", async () => ({ wildcards: (await wildcards.list()).map((w) => w.name) }));

  // ---- ワイルドカードの編集 ----

  server.get("/api/wildcards/files", async () => ({ files: await wildcards.list() }));

  server.get<{ Querystring: { name: string } }>("/api/wildcards/file", async (req) => wildcards.read(req.query.name ?? ""));

  server.put<{ Body: { name: string; text: string; mtime: number | null } }>(
    "/api/wildcards/file",
    { schema: { body: { type: "object", required: ["name", "text", "mtime"], properties: { name: { type: "string" }, text: { type: "string" }, mtime: { type: ["number", "null"] } } } } },
    async (req) => wildcards.write(req.body.name, req.body.text, req.body.mtime),
  );

  server.post<{ Body: { from: string; to: string } }>(
    "/api/wildcards/rename",
    { schema: { body: { type: "object", required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" } } } } },
    async (req) => wildcards.rename(req.body.from, req.body.to),
  );

  server.post<{ Body: { name: string } }>(
    "/api/wildcards/delete",
    { schema: { body: { type: "object", required: ["name"], properties: { name: { type: "string" } } } } },
    async (req) => wildcards.remove(req.body.name),
  );

  // 展開プレビュー: 編集中の内容 (保存前) からランダムに数件引いて、__参照__ と {a|b} を展開して返す
  const preview = new WildcardPreview(wildcards);
  server.post<{ Body: { name: string | null; text: string; count?: number } }>(
    "/api/wildcards/preview",
    {
      schema: {
        body: {
          type: "object",
          required: ["name", "text"],
          properties: { name: { type: ["string", "null"] }, text: { type: "string" }, count: { type: "integer", minimum: 1, maximum: 10, default: 4 } },
        },
      },
    },
    async (req) => preview.preview(req.body.text, req.body.name, { count: req.body.count }),
  );

  server.get("/api/loras", async () => {
    const loras = await fetchLoras();
    const root = /[\\/]models[\\/]Lora[\\/]/i;
    return {
      loras: loras
        .map((l) => {
          const rel = l.path.split(root).pop() ?? l.name;
          const sc = sidecars.get(l.path);
          const family = familyOf(sc.base);
          return { name: l.name, alias: l.alias, folder: rel.split(/[\\/]/).slice(0, -1).join("/"), base: sc.base, family, arch: archOf(family), trainedWords: sc.trainedWords, preview: !!sc.preview, mtime: sc.mtime };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  // プレビュー画像の縮小版
  server.get<{ Params: { kind: string }; Querystring: { id: string } }>("/api/thumb/:kind", async (req, reply) => {
    const { kind } = req.params;
    if (kind !== "checkpoint" && kind !== "lora") return reply.code(404).send({ error: "not found" });
    const paths = kind === "checkpoint" ? checkpointPaths : loraPaths;
    if (!paths.size) await (kind === "checkpoint" ? fetchModels() : fetchLoras());
    const file = paths.get(req.query.id);
    const preview = file && sidecars.get(file).preview;
    if (!preview) return reply.code(404).send({ error: "プレビューがありません" });
    return reply.type("image/webp").header("cache-control", "private, max-age=604800").send(await thumbnail(preview));
  });

  // Checkpoint / LoRA の一覧を Forge に読み直してもらう (フォルダに足したファイルを再起動なしで出す)。一覧そのものは呼んだ側が取り直す
  server.post<{ Body: { kind: "checkpoint" | "lora" } }>(
    "/api/models/refresh",
    { schema: { body: { type: "object", required: ["kind"], properties: { kind: { enum: ["checkpoint", "lora"] } } } } },
    async (req) => {
      await (req.body.kind === "checkpoint" ? forge.refreshCheckpoints() : forge.refreshLoras());
      sidecars.clear();
      return { ok: true };
    },
  );

  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /**
   * 生成情報にその Checkpoint / LoRA が使われているかを見る関数。
   * Checkpoint は "Model: <名前>," か "Model hash: <ハッシュ>"、LoRA はプロンプトの <lora:<名前>:…> か "Lora hashes" の中の名前
   */
  async function modelUsedIn(kind: "checkpoint" | "lora", id: string): Promise<(geninfo: string) => boolean> {
    if (kind === "checkpoint") {
      const m = (await forge.models()).find((x) => x.title === id);
      // 生成情報の "Model:" はフォルダを除いたファイル名 (拡張子なし)
      const file = basename((m?.filename ?? id.replace(/\s*\[[0-9a-f]+\]$/i, "")).replace(/\\/g, "/"));
      const name = file.slice(0, file.length - extname(file).length);
      const hash = /\[([0-9a-f]{8,})\]$/i.exec(id)?.[1];
      const re = new RegExp(`(^|[\\s,])Model: ${escapeRe(name)}(,|$)` + (hash ? `|Model hash: ${hash}\\b` : ""), "im");
      return (s) => re.test(s);
    }
    const l = (await forge.loras()).find((x) => x.name === id);
    const names = [...new Set([id, l?.alias].filter((x): x is string => !!x))].map(escapeRe).join("|");
    const re = new RegExp(`<lora:(${names}):|Lora hashes: "([^"]*, )?(${names}): `, "i");
    return (s) => re.test(s);
  }

  // 削除の前に:タグの付いた画像にその Checkpoint / LoRA が使われている枚数
  server.get<{ Querystring: { kind: "checkpoint" | "lora"; id: string } }>(
    "/api/models/usage",
    { schema: { querystring: { type: "object", required: ["kind", "id"], properties: { kind: { enum: ["checkpoint", "lora"] }, id: { type: "string" } } } } },
    async (req) => ({ tagged: await gallery.countTaggedUsing(await modelUsedIn(req.query.kind, req.query.id)) }),
  );

  // Checkpoint / LoRA の削除:付随ファイルごとゴミ箱フォルダの models/ へ移し、Forge に一覧を読み直してもらう
  server.post<{ Body: { kind: "checkpoint" | "lora"; id: string } }>(
    "/api/models/delete",
    { schema: { body: { type: "object", required: ["kind", "id"], properties: { kind: { enum: ["checkpoint", "lora"] }, id: { type: "string" } } } } },
    async (req, reply) => {
      const { kind, id } = req.body;
      if (jobs.current?.status === "running") return reply.code(409).send({ error: "生成中です。終わってから消してください" });
      const paths = kind === "checkpoint" ? checkpointPaths : loraPaths;
      if (!paths.size) await (kind === "checkpoint" ? fetchModels() : fetchLoras());
      const file = paths.get(id);
      if (!file || !existsSync(file)) return reply.code(404).send({ error: `見つかりません: ${id}` });
      const dest = join(await gallery.trashDir(), "models", kind === "checkpoint" ? "Stable-diffusion" : "Lora");
      let r;
      try {
        r = await moveModelToTrash(file, dest);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return reply.code(409).send({ error: code === "EBUSY" || code === "EPERM" ? "ファイルが使用中で動かせません (Forge が読み込んでいる可能性があります)" : (e as Error).message });
      }
      paths.delete(id);
      sidecars.clear();
      prefs.forget(kind, id);
      await (kind === "checkpoint" ? forge.refreshCheckpoints() : forge.refreshLoras()).catch((e) => server.log.warn(e));
      return r;
    },
  );

  // ---- ギャラリー ----

  const kindSchema = { type: "string", enum: ["grid", "image"] };

  server.get<{ Querystring: { kind: Kind; offset?: number; tag?: string; q?: string } }>(
    "/api/gallery",
    { schema: { querystring: { type: "object", required: ["kind"], properties: { kind: kindSchema, offset: { type: "integer", minimum: 0 }, tag: { type: "string" }, q: { type: "string" } } } } },
    async (req) => {
      const { kind, offset = 0, tag, q } = req.query;
      return gallery.list({ kind, offset, limit: 90, tag: tag === "none" || tag === "any" ? tag : tag ? Number(tag) : undefined, q: q?.trim() || undefined });
    },
  );

  server.get("/api/gallery/tags", async () => ({ tags: await gallery.customTags() }));

  server.get<{ Querystring: { path: string; kind: Kind } }>("/api/gallery/info", async (req) => gallery.info(req.query.path));

  const pathKindBody = { type: "object", required: ["path", "kind"], properties: { path: { type: "string" }, kind: kindSchema } };

  server.post<{ Body: { path: string; kind: Kind; tagId: number } }>(
    "/api/gallery/tag",
    { schema: { body: { ...pathKindBody, required: ["path", "kind", "tagId"], properties: { ...pathKindBody.properties, tagId: { type: "integer" } } } } },
    async (req) => gallery.toggleTag(req.body.path, req.body.tagId),
  );

  server.post<{ Body: { path: string; kind: Kind } }>("/api/gallery/delete", { schema: { body: pathKindBody } }, async (req) => gallery.remove(req.body.path));

  // 整理: タグの付いていないものをゴミ箱フォルダへ
  const cleanupBody = { type: "object", required: ["keepSince"], properties: { keepSince: { type: "number" } } };

  server.post<{ Body: { keepSince: number } }>("/api/cleanup/preview", { schema: { body: cleanupBody } }, async (req) => {
    const t = await gallery.cleanupTargets(req.body.keepSince);
    const tagged = await gallery.taggedInOutput();
    return { grids: t.grids.length, images: t.images.length, bytes: t.bytes, keptGrids: t.keptGrids, keptImages: t.keptImages, taggedGrids: tagged.grids.length, taggedImages: tagged.images.length };
  });

  // 出力フォルダに残っているタグ付き (保管庫を使う前に IIB で付けた分) を保管庫へ
  server.post("/api/cleanup/migrate-tagged", async () => gallery.migrateTagged());

  server.post<{ Body: { keepSince: number } }>("/api/cleanup/run", { schema: { body: cleanupBody } }, async (req) => gallery.cleanup(req.body.keepSince));

  // ---- ゴミ箱 (画像・モデル・ワイルドカード) ----

  server.get("/api/trash", async () => trash.list());

  server.get<{ Querystring: { id: string } }>("/api/trash/thumb", async (req, reply) => {
    const p = await trash.previewOf(req.query.id ?? "");
    if (!p) return reply.code(404).send({ error: "プレビューがありません" });
    return reply.type("image/webp").header("cache-control", "private, max-age=604800").send(await thumbnail(p, 256));
  });

  const idsBody = { type: "object", required: ["ids"], properties: { ids: { type: "array", items: { type: "string" }, minItems: 1 } } };

  // 選んだものを完全に削除する
  server.post<{ Body: { ids: string[] } }>("/api/trash/delete", { schema: { body: idsBody } }, async (req) => trash.remove(req.body.ids));

  // 元の場所へ戻す。モデルを戻したら Forge に一覧を読み直してもらう
  server.post<{ Body: { ids: string[] } }>("/api/trash/restore", { schema: { body: idsBody } }, async (req) => {
    const r = await trash.restore(req.body.ids);
    for (const kind of ["checkpoint", "lora"] as const) {
      if (!r.kinds.includes(kind)) continue;
      (kind === "checkpoint" ? checkpointPaths : loraPaths).clear();
      await (kind === "checkpoint" ? forge.refreshCheckpoints() : forge.refreshLoras()).catch((e) => server.log.warn(e));
    }
    if (r.kinds.some((k) => k === "checkpoint" || k === "lora")) sidecars.clear();
    return { restored: r.restored, failed: r.failed };
  });

  server.post("/api/trash/empty", async () => {
    await trash.empty();
    return { ok: true };
  });

  server.get<{ Params: { kind: string }; Querystring: { path: string; t: string } }>("/api/gallery/image/:kind", async (req, reply) => {
    if (req.params.kind !== "thumb" && req.params.kind !== "file") return reply.code(404).send({ error: "not found" });
    const res = await gallery.fetchImage(req.query.path, req.query.t ?? "", req.params.kind === "thumb");
    if (!res.ok) return reply.code(res.status).send({ error: `IIB が ${res.status} を返しました` });
    return reply
      .type(res.headers.get("content-type") ?? "application/octet-stream")
      .header("cache-control", "private, max-age=31536000, immutable")
      .send(Buffer.from(await res.arrayBuffer()));
  });

  // 端末をまたいで共有する設定。bases はベースモデルごとの既定 (組み込みか自分で変えたものがあるものだけ。無いものは params: null, modules: [])
  function prefsView() {
    const p = prefs.value;
    const families = new Set([...Object.keys(builtinBaseSettings), ...Object.keys(p.baseSettings)]);
    const bases = Object.fromEntries(
      [...families].map((f) => [f, { ...prefs.baseSettings(f), custom: { params: p.baseSettings[f]?.params !== undefined, modules: p.baseSettings[f]?.modules !== undefined } }]),
    );
    return { ...p, bases };
  }

  server.get("/api/prefs", async () => prefsView());

  // TE / VAE に選べるファイル。folder は "VAE" / "text_encoder" など
  server.get("/api/modules", async () => ({
    modules: (await forge.modules())
      .map((m) => ({ name: m.model_name, folder: m.filename.split(/[\\/]/).slice(-2, -1)[0] ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));

  const modelParamsSchema = {
    type: ["object", "null"],
    required: ["width", "height", "steps", "cfg", "sampler", "scheduler"],
    properties: {
      width: { type: "integer", minimum: 64, maximum: 4096, multipleOf: 8 },
      height: { type: "integer", minimum: 64, maximum: 4096, multipleOf: 8 },
      steps: { type: "integer", minimum: 1, maximum: 150 },
      cfg: { type: "number", minimum: 0, maximum: 30 },
      sampler: { type: "string" },
      scheduler: { type: "string" },
    },
  };
  const modulesSchema = { type: ["array", "null"], items: { type: "string" } };

  // ベースモデルの既定を変える (null の項目は組み込みの既定に戻す)
  server.put<{ Body: { family: string; params?: ModelParams | null; modules?: string[] | null } }>(
    "/api/prefs/base",
    { schema: { body: { type: "object", required: ["family"], properties: { family: { type: "string", minLength: 1 }, params: modelParamsSchema, modules: modulesSchema } } } },
    async (req) => {
      const { family, ...patch } = req.body;
      prefs.setBase(family, patch);
      return prefsView();
    },
  );

  // モデルごとの設定を変える (null の項目は消してベースモデルの既定に戻す)
  server.put<{ Body: { id: string; params?: null; modules?: string[] | null } }>(
    "/api/prefs/model",
    { schema: { body: { type: "object", required: ["id"], properties: { id: { type: "string", minLength: 1 }, params: { type: "null" }, modules: modulesSchema } } } },
    async (req) => {
      const { id, ...patch } = req.body;
      prefs.setModel(id, patch);
      return prefsView();
    },
  );

  server.put<{ Body: { kind: "checkpoint" | "lora"; id: string; on: boolean } }>(
    "/api/prefs/favorite",
    {
      schema: {
        body: {
          type: "object",
          required: ["kind", "id", "on"],
          properties: { kind: { enum: ["checkpoint", "lora"] }, id: { type: "string" }, on: { type: "boolean" } },
        },
      },
    },
    async (req) => {
      prefs.setFavorite(req.body.kind, req.body.id, req.body.on);
      return prefsView();
    },
  );

  const generateSchema = {
    body: {
      type: "object",
      additionalProperties: false,
      required: ["checkpoint", "prompt", "negative", "width", "height", "steps", "cfg", "sampler", "scheduler", "seed", "batch"],
      properties: {
        checkpoint: { type: "string", minLength: 1 },
        prompt: { type: "string" },
        negative: { type: "string" },
        width: { type: "integer", minimum: 64, maximum: 4096, multipleOf: 8 },
        height: { type: "integer", minimum: 64, maximum: 4096, multipleOf: 8 },
        steps: { type: "integer", minimum: 1, maximum: 150 },
        cfg: { type: "number", minimum: 0, maximum: 30 },
        sampler: { type: "string" },
        scheduler: { type: "string" },
        seed: { type: "integer", minimum: -1 },
        batch: { type: "integer", minimum: 1, maximum: 8 },
        save: { type: "boolean", default: true },
        fast: { type: "boolean", default: false },
        dmd2: { type: "string", enum: ["off", "fast", "balanced"], default: "off" },
        pag: { type: "boolean", default: false },
        apg: { type: "boolean", default: false },
      },
    },
  };

  // 生成の前の確認 (server/precheck.ts)。Forge は知らない Checkpoint / TE / VAE / LoRA を黙って捨てるので、先に止めて分かる言葉にする
  const precheckDeps: PrecheckDeps = {
    async checkpointFile(title) {
      if (!checkpointPaths.has(title)) await fetchModels();
      return checkpointPaths.get(title) ?? null;
    },
    baseOf: (file) => sidecars.get(file).base,
    modulesFor: (checkpoint, family) => prefs.modulesFor(checkpoint, family),
    forge,
    dmd2Lora: cfg.dmd2Lora,
  };

  server.post<{ Body: GenerateParams }>("/api/generate", { schema: generateSchema }, async (req) => {
    const modules = await precheck(req.body, precheckDeps);
    const job = jobs.start(req.body, modules);
    prefs.recordGenerate(req.body);
    return { id: job.id };
  });

  server.post("/api/interrupt", async () => {
    await jobs.interrupt();
    return { ok: true };
  });

  function jobView(job: Job) {
    return {
      id: job.id,
      status: job.status,
      params: job.params,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt ?? null,
      imageCount: job.images.length,
      seeds: job.seeds,
      prompts: job.prompts,
      interrupted: job.interrupted,
      error: job.error ?? null,
    };
  }

  // 直近のジョブの状態と、最後に成功したジョブ。生成中なら Forge の進捗とライブプレビューも付ける
  server.get("/api/job", async () => {
    const job = jobs.current;
    const last = jobs.last && jobView(jobs.last);
    if (!job) return { job: null, progress: null, last };
    if (job.status !== "running") {
      // 画面がすぐ取りに来るので、表示用の WebP を先に作り始めておく
      for (const img of jobs.last?.images ?? []) void viewImage(img).catch(() => {});
      return { job: jobView(job), progress: null, last };
    }
    const p = await forge.progress(true).catch(() => null);
    // 進捗を待っている間に生成が終わることがあるので、job と last は待ったあとに読み直す
    // (先に読んだ last のまま「完了」を返すと、画面がポーリングをやめて前回の画像が残り続ける)
    return {
      job: jobView(job),
      last: jobs.last && jobView(jobs.last),
      progress: p && {
        ratio: p.progress,
        eta: p.eta_relative,
        step: p.state.sampling_step,
        steps: p.state.sampling_steps,
        preview: p.current_image ? `data:image/png;base64,${p.current_image}` : null,
      },
    };
  });

  // 生成画面とビューアで見る用の軽い WebP (PNG の原寸は 1 枚 2MB 近くあり、スマホの回線だと読み込みの間ほかの通信が詰まるため)。
  // 品質 92 で 150KB 前後。PSNR 42dB ほどで、画面のサイズではまず見分けがつかない
  const viewImages = new WeakMap<Buffer, Promise<Buffer>>();
  function viewImage(png: Buffer) {
    let p = viewImages.get(png);
    if (!p) viewImages.set(png, (p = sharp(png).webp({ quality: 92 }).toBuffer()));
    return p;
  }

  server.get<{ Params: { id: string; index: string }; Querystring: { view?: string } }>("/api/job/:id/image/:index", async (req, reply) => {
    const image = jobs.find(req.params.id)?.images[Number(req.params.index)];
    if (!image) return reply.code(404).send({ error: "画像がありません" });
    if (req.query.view) return reply.type("image/webp").header("cache-control", "private, max-age=86400").send(await viewImage(image));
    return reply.type("image/png").header("cache-control", "private, max-age=86400").send(image);
  });

  // 本番はビルド済みフロントを配信する (開発時は Vite dev server が /api をここへプロキシする)
  const dist = opts.dist === undefined ? fileURLToPath(new URL("../web/dist", import.meta.url)) : opts.dist;
  if (dist && existsSync(dist)) {
    await server.register(fastifyStatic, { root: dist });
    server.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
      return reply.sendFile("index.html");
    });
  }

  return server;
}
