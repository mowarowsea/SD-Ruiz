import { faArrowUpRightFromSquare, faCheck, faChevronLeft, faCopy, faDownload, faHeart, faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, baseLabel, type CivitaiFound, civitaiImage, type CivitaiModel, type CivitaiPost, type GenerateParams, type Meta, type OwnedModels } from "../api";
import { civitaiPageUrl, hashKey, lookupsFor, resolveLoras, shortCount, versionKey } from "../civitai";
import { copyText } from "../clipboard";
import { Heading } from "../components/Heading";
import { SampleInfo } from "../components/RecommendSheet";
import { Sheet } from "../components/Sheet";
import { BaseBadge, FilterChips } from "../components/Thumb";
import { usePersistentState } from "../hooks";

type ModelType = "checkpoint" | "lora";
const types: { id: ModelType; label: string }[] = [
  { id: "checkpoint", label: "Checkpoint" },
  { id: "lora", label: "LoRA" },
];
/** id は Civitai の baseModels の名前 */
const bases = [
  { id: "", label: "すべて" },
  { id: "Illustrious", label: "Illustrious" },
  { id: "NoobAI", label: "NoobAI" },
  { id: "Pony", label: "Pony" },
  { id: "SDXL 1.0", label: "SDXL" },
  { id: "Anima", label: "Anima" },
  { id: "SD 1.5", label: "SD 1.5" },
  { id: "Flux.1 D", label: "Flux" },
];
/** 並び順と期間をまとめて 1 つで選ぶ */
const orders = [
  { id: "month", label: "今月の人気", sort: "Most Downloaded", period: "Month" },
  { id: "week", label: "今週の人気", sort: "Most Downloaded", period: "Week" },
  { id: "all", label: "全期間の人気", sort: "Most Downloaded", period: "AllTime" },
  { id: "new", label: "新しい順", sort: "Newest", period: "AllTime" },
];
const isR18 = (level: number) => level >= 4;

/** 続きのある一覧。条件 (fetchPage) が変わったら初めから読み直す */
function usePaged<T extends { id: number }>(fetchPage: (cursor?: string) => Promise<{ items: T[]; next: string | null }>) {
  const [state, setState] = useState<{ items: T[]; next: string | null; loading: boolean; error: string | null }>({ items: [], next: null, loading: true, error: null });
  // 条件を変えたあとに、前の条件の答えが遅れて届いても混ぜない
  const generation = useRef(0);
  const busy = useRef(false);
  const load = useCallback(
    async (cursor?: string) => {
      if (cursor && busy.current) return;
      const mine = cursor ? generation.current : ++generation.current;
      busy.current = true;
      setState((s) => ({ items: cursor ? s.items : [], next: cursor ? s.next : null, loading: true, error: null }));
      try {
        const r = await fetchPage(cursor);
        if (mine !== generation.current) return;
        setState((s) => {
          const known = new Set(s.items.map((x) => x.id));
          return { items: [...s.items, ...r.items.filter((x) => !known.has(x.id))], next: r.next, loading: false, error: null };
        });
      } catch (e) {
        if (mine === generation.current) setState((s) => ({ ...s, loading: false, error: (e as Error).message }));
      } finally {
        if (mine === generation.current) busy.current = false;
      }
    },
    [fetchPage],
  );
  useEffect(() => {
    void load();
    return () => void generation.current++;
  }, [load]);
  return { ...state, more: () => void load(state.next ?? undefined) };
}

/** 一覧の一番下。見えたら続きを読む。auto が false なら押したときだけ */
function More({ next, loading, error, auto = true, onMore }: { next: string | null; loading: boolean; error: string | null; auto?: boolean; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onMore);
  cb.current = onMore;
  const watch = auto && next !== null && !loading && !error;
  useEffect(() => {
    if (!watch || !ref.current) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && cb.current(), { rootMargin: "800px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [watch, next]);
  return (
    <div ref={ref} className="py-6 text-center text-sm text-muted">
      {loading ? (
        "読み込み中…"
      ) : error ? (
        <>
          <p className="mb-2 text-xs text-danger">{error}</p>
          <button onClick={onMore} className="rounded-full border border-line px-4 py-1.5 text-xs text-accent">
            もう一度
          </button>
        </>
      ) : (
        next !== null &&
        !auto && (
          <button onClick={onMore} className="rounded-full border border-line px-4 py-1.5 text-xs text-accent">
            続きを探す
          </button>
        )
      )}
    </div>
  );
}

/** Civitai の画像。R18 は隠す設定ならぼかす */
function CivitaiImg({ url, nsfwLevel, r18, width = 450 }: { url: string; nsfwLevel: number; r18: boolean; width?: number }) {
  const hide = isR18(nsfwLevel) && !r18;
  return (
    <>
      <img src={civitaiImage(url, width)} alt="" loading="lazy" decoding="async" className={`size-full object-cover ${hide ? "scale-110 blur-xl" : ""}`} />
      {hide && <span className="absolute inset-0 grid place-items-center text-xs text-white/80">R18</span>}
    </>
  );
}

function CopyUrlButton({ url, children = "URL をコピー" }: { url: string; children?: ReactNode }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 1500);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button onClick={async () => setState((await copyText(url)) ? "done" : "failed")} className="flex-none rounded-full border border-line px-3 py-1.5 text-xs text-accent">
      <FontAwesomeIcon icon={state === "done" ? faCheck : faCopy} className="mr-1.5" />
      {state === "done" ? "コピーしました" : state === "failed" ? "コピーできません" : children}
    </button>
  );
}

/** Civitai のモデルを探し、そのモデルで作られた投稿のプロンプトを生成画面へ持っていく */
export function CivitaiPage({ active, meta, onUse }: { active: boolean; meta: Meta | null; onUse: (patch: Partial<GenerateParams>, skipped: string[]) => boolean }) {
  const [filter, setFilter] = usePersistentState<{ type: ModelType; base: string; order: string }>("ruiz.civitai", { type: "checkpoint", base: "", order: "month" });
  // R18 の表示は「推奨と作例」と同じ設定を使う
  const [opts, setOpts] = usePersistentState("ruiz.samples", { r18: false });
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const order = orders.find((o) => o.id === filter.order) ?? orders[0];
  const fetchPage = useCallback(
    // 名前で探すときは期間で絞らない (今月落とされていない古いモデルも見つかるよう)
    (cursor?: string) => api.civitaiModels({ q, type: filter.type, base: filter.base, sort: order.sort, period: q ? "AllTime" : order.period, cursor }),
    [q, filter.type, filter.base, order],
  );
  const list = usePaged<CivitaiModel>(fetchPage);

  // 落としたばかりのモデルも「所持」になるよう、画面を開くたびに読み直す
  const [owned, setOwned] = useState<OwnedModels | null>(null);
  useEffect(() => {
    if (active) api.civitaiOwned().then(setOwned, () => setOwned((o) => o ?? { known: false, checkpoints: [], loras: [] }));
  }, [active]);
  const ownedModels = useMemo(() => new Set([...(owned?.checkpoints ?? []), ...(owned?.loras ?? [])].map((m) => m.modelId)), [owned]);

  // 開いているモデルと投稿。スマホの「戻る」で 1 段ずつ閉じられるよう、履歴に深さを積む
  const [model, setModel] = useState<CivitaiModel | null>(null);
  const [post, setPost] = useState<CivitaiPost | null>(null);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const depth = Number((e.state as { civitai?: number } | null)?.civitai) || 0;
      if (depth < 2) setPost(null);
      if (depth < 1) setModel(null);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const openModel = (m: CivitaiModel) => {
    history.pushState({ civitai: 1 }, "");
    setModel(m);
  };
  const openPost = (p: CivitaiPost) => {
    history.pushState({ civitai: 2 }, "");
    setPost(p);
  };
  const back = useCallback(() => history.back(), []);

  // 画面を切り替えても一覧の位置に戻る
  const scroll = useRef(0);
  useLayoutEffect(() => {
    if (!active) return;
    scrollTo(0, scroll.current);
    const save = () => void (scroll.current = scrollY);
    addEventListener("scroll", save, { passive: true });
    return () => removeEventListener("scroll", save);
  }, [active]);

  return (
    <div className="pb-24">
      <Heading
        as="h1"
        info={"Civitai のモデルを探して、そのモデルで作られた投稿を見られます。気に入った投稿のプロンプトは生成画面に入れられます (持っていないモデルでも)。\nダウンロードはしません。モデルのページの URL をコピーできます。"}
        aside={
          <button onClick={() => setOpts({ r18: !opts.r18 })} aria-pressed={opts.r18} className={`rounded-full border px-2.5 py-1 text-2xs ${opts.r18 ? "border-accent text-accent" : "border-line text-muted"}`}>
            R18 を表示
          </button>
        }
      >
        Civitai
      </Heading>

      <form
        className="field flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(input.trim());
          (document.activeElement as HTMLElement | null)?.blur();
        }}
      >
        <FontAwesomeIcon icon={faMagnifyingGlass} className="text-xs text-muted" />
        <input
          type="search"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value) setQ("");
          }}
          placeholder="モデルの名前で探す"
          enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </form>
      <FilterChips items={bases} value={filter.base} onChange={(base) => setFilter({ ...filter, base })} />
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex flex-none rounded-full border border-line p-0.5 text-xs">
          {types.map((t) => (
            <button key={t.id} onClick={() => setFilter({ ...filter, type: t.id })} className={`rounded-full px-3 py-1 ${filter.type === t.id ? "bg-accent text-accent-ink" : "text-muted"}`}>
              {t.label}
            </button>
          ))}
        </div>
        <select value={order.id} onChange={(e) => setFilter({ ...filter, order: e.target.value })} aria-label="並び順" className="rounded-xl border border-line bg-surface px-2 py-1.5 text-xs text-muted">
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {list.items.map((m) => {
          const cover = opts.r18 ? m.cover : (m.safeCover ?? m.cover);
          return (
            <button key={m.id} onClick={() => openModel(m)} className="relative aspect-[2/3] overflow-hidden rounded-xl bg-surface2 text-left">
              {cover && <CivitaiImg url={cover.url} nsfwLevel={cover.nsfwLevel} r18={opts.r18} />}
              <span className="absolute inset-x-1.5 top-1.5 flex items-start justify-between">
                <BaseBadge label={baseLabel(m.versions[0].base)} />
                {ownedModels.has(m.id) && <span className="rounded-md bg-accent px-1.5 py-0.5 text-2xs leading-none text-accent-ink">所持</span>}
              </span>
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-2 pt-8 pb-2 text-white">
                <span className="line-clamp-2 text-xs leading-snug font-semibold">{m.name}</span>
                <span className="mt-0.5 flex gap-2.5 text-2xs text-white/70">
                  <span>
                    <FontAwesomeIcon icon={faDownload} /> {shortCount(m.downloads)}
                  </span>
                  <span>
                    <FontAwesomeIcon icon={faHeart} /> {shortCount(m.likes)}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!list.loading && !list.error && !list.items.length && <p className="pt-10 text-center text-sm text-muted">モデルが見つかりません</p>}
      {active && <More next={list.next} loading={list.loading} error={list.error} onMore={list.more} />}

      {model && <ModelSheet model={model} owned={owned} r18={opts.r18} onClose={() => !post && back()} onOpen={openPost} />}
      {post && (
        <PostSheet
          post={post}
          owned={owned}
          meta={meta}
          onClose={back}
          onUse={(patch, skipped) => {
            if (!onUse(patch, skipped)) return;
            // 生成画面へ移る。開いていた分の履歴も戻す (残すと「戻る」が空振りする)
            history.go(-2);
          }}
        />
      )}
    </div>
  );
}

/** モデルのバージョンと、そのバージョンで作られた投稿 */
function ModelSheet({ model, owned, r18, onClose, onOpen }: { model: CivitaiModel; owned: OwnedModels | null; r18: boolean; onClose: () => void; onOpen: (p: CivitaiPost) => void }) {
  const [versionId, setVersionId] = useState(model.versions[0].id);
  const [sort, setSort] = useState("Most Reactions");
  const [opts, setOpts] = usePersistentState("ruiz.civitai.posts", { all: false });
  const version = model.versions.find((v) => v.id === versionId) ?? model.versions[0];
  const fetchPage = useCallback((cursor?: string) => api.civitaiPosts(versionId, sort, cursor), [versionId, sort]);
  const list = usePaged<CivitaiPost>(fetchPage);
  const shown = opts.all ? list.items : list.items.filter((p) => !p.noInfo);
  const ownedVersions = useMemo(() => new Set([...(owned?.checkpoints ?? []), ...(owned?.loras ?? [])].map((m) => m.versionId)), [owned]);
  const url = civitaiPageUrl(model.id, version.id);
  // プロンプト付きが出てこないのに、裏でどこまでも読み続けない
  const auto = shown.length * 4 >= list.items.length;

  return (
    <Sheet open wide onClose={onClose} title="投稿された画像" aside={<CivitaiLink url={url} />}>
      <p className="text-sm font-semibold break-words">{model.name}</p>
      <p className="mt-0.5 text-2xs text-muted">{[model.creator && `@${model.creator}`, model.type, version.base].filter(Boolean).join(" · ")}</p>
      <div className="mt-3 flex items-center gap-2">
        <select value={version.id} onChange={(e) => setVersionId(Number(e.target.value))} aria-label="バージョン" className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-2 py-2 text-xs">
          {model.versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.base ? ` (${v.base})` : ""}
              {ownedVersions.has(v.id) ? " ✓ 所持" : ""}
            </option>
          ))}
        </select>
        <CopyUrlButton url={url} />
      </div>
      {version.trainedWords.length > 0 && <p className="mt-2 font-mono text-2xs break-words text-muted">トリガー: {version.trainedWords.join(" / ")}</p>}
      <div className="mt-3 mb-2 flex items-center justify-between gap-2">
        <button onClick={() => setOpts({ all: !opts.all })} aria-pressed={!opts.all} className={`rounded-full border px-2.5 py-1 text-2xs ${opts.all ? "border-line text-muted" : "border-accent text-accent"}`}>
          プロンプト付きだけ
        </button>
        <button onClick={() => setSort(sort === "Newest" ? "Most Reactions" : "Newest")} className="rounded-full border border-line px-2.5 py-1 text-2xs text-muted">
          {sort === "Newest" ? "新しい順" : "人気順"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {shown.map((p) => (
          <button key={p.id} onClick={() => onOpen(p)} className="relative overflow-hidden rounded-xl bg-surface2" style={{ aspectRatio: p.width && p.height ? `${p.width} / ${p.height}` : "2 / 3" }}>
            <CivitaiImg url={p.url} nsfwLevel={p.nsfwLevel} r18={r18} />
            {p.noInfo && <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-2xs text-white/90">生成情報なし</span>}
          </button>
        ))}
      </div>
      {!list.loading && !list.error && !shown.length && <p className="pt-8 text-center text-sm text-muted">{list.items.length ? "プロンプト付きの投稿がまだ見つかりません" : "投稿がありません"}</p>}
      <More next={list.next} loading={list.loading} error={list.error} auto={auto} onMore={list.more} />
    </Sheet>
  );
}

function CivitaiLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="text-accent">
      Civitai <FontAwesomeIcon icon={faArrowUpRightFromSquare} className="text-2xs" />
    </a>
  );
}

/** 投稿の LoRA のうち、名前では手元にあるか決まらないものを Civitai に聞く。done は全部聞き終わったか */
function useFoundLoras(post: CivitaiPost, owned: OwnedModels | null) {
  const [found, setFound] = useState<{ map: ReadonlyMap<string, CivitaiFound | null>; done: boolean }>({ map: new Map(), done: false });
  useEffect(() => {
    if (!owned) return;
    let alive = true;
    const { hashes, versions } = owned.known ? lookupsFor(post, owned) : { hashes: [], versions: [] };
    setFound({ map: new Map(), done: false });
    void Promise.all([
      ...hashes.map(async (hash) => [hashKey(hash), await api.civitaiFind({ hash }).catch(() => null)] as const),
      ...versions.map(async (version) => [versionKey(version), await api.civitaiFind({ version }).catch(() => null)] as const),
    ]).then((entries) => alive && setFound({ map: new Map(entries), done: true }));
    return () => {
      alive = false;
    };
  }, [post, owned]);
  return found;
}

function PostSheet({ post, owned, meta, onClose, onUse }: { post: CivitaiPost; owned: OwnedModels | null; meta: Meta | null; onClose: () => void; onUse: (patch: Partial<GenerateParams>, skipped: string[]) => void }) {
  const { map, done } = useFoundLoras(post, owned);
  const known = !!owned?.known;
  const resolved = useMemo(() => (owned && known ? resolveLoras(post, owned, map) : { prompt: post.prompt, renamed: [], missing: [] }), [post, owned, known, map]);
  const hasLora = post.loraVersions.length > 0 || /<lora:/i.test(post.prompt);

  return (
    <Sheet open wide onClose={onClose} title="投稿" aside={post.by && `@${post.by}`}>
      <button onClick={onClose} className="mb-3 text-xs text-accent">
        <FontAwesomeIcon icon={faChevronLeft} /> 一覧へ
      </button>
      {/* 幅の広い画面では、画像の横にプロンプトを並べる */}
      <div className="sm:grid sm:grid-cols-2 sm:items-start sm:gap-5">
        <img src={civitaiImage(post.url, 1024)} alt="" className="mx-auto max-h-[50vh] rounded-xl object-contain sm:sticky sm:top-0 sm:max-h-[75vh]" />
        <div className="min-w-0">
          {post.noInfo ? (
            <p className="mt-3 rounded-lg bg-surface2 px-3 py-2 text-xs leading-relaxed">この投稿には生成情報 (プロンプトや設定) が付いていないので、見るだけです</p>
          ) : (
            <>
              {post.extras.length > 0 && <p className="mt-3 text-2xs text-muted">{post.extras.join(" と ")} で仕上げた画像です (同じ設定でも、ここまでの絵にはなりません)</p>}
              {hasLora && !known && <p className="mt-3 rounded-lg bg-surface2 px-3 py-2 text-xs leading-relaxed">{owned ? "Forge が止まっているので、LoRA を持っているか確かめられません。プロンプトは投稿のままです" : "持っている LoRA を確かめています…"}</p>}
              {known && hasLora && !done && <p className="mt-3 text-2xs text-muted">LoRA を Civitai で調べています…</p>}
              {known && done && resolved.missing.length > 0 && (
                <div className="mt-3 rounded-lg bg-surface2 px-3 py-2 text-xs leading-relaxed">
                  <p>持っていない LoRA (プロンプトには入れていません)</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {resolved.missing.map((m) => (
                      <li key={m.name} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 font-mono text-2xs break-all">
                          {m.name}
                          {!m.found && <span className="text-muted"> (Civitai で見つかりません)</span>}
                        </span>
                        {m.found && <CopyUrlButton url={civitaiPageUrl(m.found.modelId, m.found.versionId)}>URL</CopyUrlButton>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {resolved.renamed.length > 0 && <p className="mt-2 text-2xs break-all text-muted">手元の名前に直した LoRA: {resolved.renamed.map((r) => `${r.from} → ${r.to}`).join("、")}</p>}
              {/* 調べ終わる前に使うと、名前の違う手持ちの LoRA まで外れてしまうので、終わるまで出さない */}
              {(done || !hasLora) && <SampleInfo sample={{ ...post, prompt: resolved.prompt }} meta={meta} useNote="Checkpoint は今のまま変えません" onUse={onUse} />}
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}
