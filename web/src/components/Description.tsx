import { faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type CivitaiDescription, type DescriptionBlock } from "../api";
import { chunkBlocks } from "../civitai";
import { usePersistentState } from "../hooks";
import { CivitaiLink } from "./Sample";
import { Sheet } from "./Sheet";

/** モデルの説明文。開き直すかバージョンを変えたら読み直す */
export function useDescription(modelId: number, versionId: number) {
  const [state, setState] = useState<{ desc: CivitaiDescription | null; error: boolean }>({ desc: null, error: false });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    // バージョンを変えたときは、届くまで前のを出したままにする (下の画像が動かないよう)
    setState((s) => ({ ...s, error: false }));
    api.civitaiDescription(modelId, versionId).then(
      (desc) => alive && setState({ desc, error: false }),
      () => alive && setState({ desc: null, error: true }),
    );
    return () => {
      alive = false;
    };
  }, [modelId, versionId, tries]);
  return { ...state, retry: () => setTries((n) => n + 1) };
}

/** 説明文の出だしだけ見せて、押すと全文を開く (全文は長いと 3 万字あり、その場で広げると投稿が遠くなる) */
export function DescriptionCard({ desc, error, onOpen, onRetry }: { desc: CivitaiDescription | null; error: boolean; onOpen: () => void; onRetry: () => void }) {
  const blocks = desc && [...desc.model, ...desc.version];
  const empty = blocks?.length === 0;
  const excerpt = blocks && (blocks.filter((b) => b.kind !== "h").slice(0, 3).map((b) => b.text).join(" ") || blocks[0]?.text);
  return (
    <button onClick={error ? onRetry : onOpen} disabled={!error && (!desc || empty)} className="mt-3 flex w-full items-center gap-3 rounded-xl bg-surface2 px-3 py-2.5 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold">説明</span>
        {/* 読み込みの前後で下の画像が動かないよう、いつも 2 行ぶん取る */}
        <span className="mt-0.5 line-clamp-2 min-h-[2lh] text-2xs leading-relaxed break-words text-muted">
          {error ? "説明を読めませんでした。押すとやり直します" : !desc ? "読み込み中…" : empty ? "説明はありません" : excerpt}
        </span>
      </span>
      {!!desc && !empty && !error && <FontAwesomeIcon icon={faChevronRight} className="flex-none text-xs text-muted" />}
    </button>
  );
}

export function DescriptionSheet({ desc, name, versionName, url, onClose }: { desc: CivitaiDescription; name: string; versionName: string; url: string; onClose: () => void }) {
  const [opts, setOpts] = usePersistentState("ruiz.civitai.description", { ja: true });
  const ja = opts.ja && desc.translatable;
  return (
    <Sheet open onClose={onClose} title="説明" aside={<CivitaiLink url={url} />}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold break-words">{name}</p>
        {desc.translatable && (
          <div className="flex flex-none rounded-full border border-line p-0.5 text-xs">
            {[true, false].map((v) => (
              <button key={String(v)} onClick={() => setOpts({ ja: v })} aria-pressed={ja === v} className={`rounded-full px-3 py-1 ${ja === v ? "bg-accent text-accent-ink" : "text-muted"}`}>
                {v ? "日本語" : "原文"}
              </button>
            ))}
          </div>
        )}
      </div>
      <Section title={`このバージョン (${versionName})`} blocks={desc.version} ja={ja} />
      <Section title="モデル全体" blocks={desc.model} ja={ja} />
    </Sheet>
  );
}

function Section({ title, blocks, ja }: { title: string; blocks: DescriptionBlock[]; ja: boolean }) {
  const chunks = useMemo(() => chunkBlocks(blocks), [blocks]);
  if (!blocks.length) return null;
  return (
    <section className="mb-6">
      <h3 className="mb-2 border-b border-line pb-1 text-xs text-muted">{title}</h3>
      {chunks.map((c, i) => (
        <Chunk key={i} blocks={c} ja={ja} />
      ))}
    </section>
  );
}

/** ひと続きの段落。見えるところまで来たら和訳を頼む (全部まとめて訳すと長く待つうえ、Groq の無料枠を使い切る) */
function Chunk({ blocks, ja }: { blocks: DescriptionBlock[]; ja: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [translated, setTranslated] = useState<string[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | { error: string }>("idle");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const translate = useCallback(async () => {
    const texts = blocks.filter((b) => b.kind !== "pre").map((b) => b.text);
    if (!texts.length) return setTranslated(blocks.map((b) => b.text));
    setState("loading");
    try {
      const out = await api.translate(texts);
      if (!alive.current) return;
      let i = 0;
      setTranslated(blocks.map((b) => (b.kind === "pre" ? b.text : (out[i++] ?? b.text))));
      setState("idle");
    } catch (e) {
      if (alive.current) setState({ error: (e as Error).message });
    }
  }, [blocks]);

  const waiting = ja && !translated && state === "idle";
  useEffect(() => {
    if (!waiting || !ref.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && void translate(), { rootMargin: "300px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [waiting, translate]);

  return (
    <div ref={ref}>
      {ja && state === "loading" && <p className="mb-2 text-2xs text-accent">和訳しています… (それまで原文を出します)</p>}
      {ja && typeof state === "object" && (
        <p className="mb-2 text-2xs text-danger">
          {state.error}
          <button onClick={() => void translate()} className="ml-2 rounded-full border border-line px-2.5 py-1 text-accent">
            もう一度
          </button>
        </p>
      )}
      {blocks.map((b, i) => (
        <BlockView key={i} kind={b.kind} depth={b.depth} text={ja && translated ? translated[i] : b.text} />
      ))}
    </div>
  );
}

function BlockView({ kind, depth, text }: DescriptionBlock) {
  if (kind === "h") return <h4 className="mt-5 mb-2 text-sm leading-relaxed font-semibold break-words whitespace-pre-line first:mt-0">{text}</h4>;
  if (kind === "pre") return <pre className="mb-3 rounded-lg bg-surface2 px-3 py-2 font-mono text-2xs leading-relaxed break-words whitespace-pre-wrap">{text}</pre>;
  if (kind === "li")
    return (
      <p className="mb-1.5 flex gap-2 text-sm leading-relaxed" style={{ paddingLeft: `${Math.min(depth, 3)}rem` }}>
        <span className="flex-none text-muted">・</span>
        <span className="min-w-0 break-words whitespace-pre-line">{text}</span>
      </p>
    );
  return <p className="mb-3 text-sm leading-relaxed break-words whitespace-pre-line">{text}</p>;
}
