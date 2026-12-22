import { faArrowRotateRight } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type ReactNode, useState } from "react";
import { formatRange, sampleImage, type GenerateParams, type Meta, type RecommendView, type Sample } from "../api";
import { schedulerLabel } from "../recommend";
import { CivitaiLink, isR18, R18Button, SampleDetail, SampleGrid, SampleInfo, SampleTile, useR18 } from "./Sample";
import { Sheet } from "./Sheet";

/** モデル (Checkpoint / LoRA) の推奨設定と作例。作例のプロンプト・設定を生成画面に入れられる */
export function RecommendSheet({
  open,
  onClose,
  view,
  meta,
  onRefresh,
  onUse,
  name,
  useNote,
}: {
  open: boolean;
  onClose: () => void;
  view: RecommendView | null;
  meta: Meta | null;
  onRefresh: () => Promise<void>;
  /** 作例を使う。skipped は Forge に合わずに入れなかった項目。入れたら true (上書きの確認でやめたら false で、シートは閉じない) */
  onUse: (patch: Partial<GenerateParams>, skipped: string[]) => boolean;
  /** Civitai の名前が分かるまで出すモデルの名前 (一覧から開いたとき) */
  name?: string;
  /** 作例を使うときに、上書きのほかにすること (「Checkpoint もこのモデルに切り替えます」など) */
  useNote?: string;
}) {
  const [selected, setSelected] = useState<Sample | null>(null);
  const [r18, setR18] = useR18();
  const [refreshing, setRefreshing] = useState(false);
  const close = () => {
    setSelected(null);
    onClose();
  };
  const entry = view?.entry;
  const rec = entry?.rec;
  const samples = entry?.samples ?? [];
  // 取得待ちのあいだと、Civitai に無いモデルは出さない
  const canRefresh = !!view && view.status !== "pending" && view.status !== "none";

  const refresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const link = view?.url && <CivitaiLink url={view.url} />;

  return (
    <>
      <Sheet open={open} onClose={close} title="推奨と作例" aside={link}>
        {(entry?.name || name || canRefresh) && (
          <div className="mb-3 flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-xs text-muted">
              {entry?.name ?? name}
              {entry && <span className="ml-1.5">· {new Date(entry.fetchedAt).toLocaleDateString()} 取得</span>}
            </p>
            {canRefresh && (
              <button onClick={refresh} disabled={refreshing} className="flex-none rounded-full border border-line px-2.5 py-1 text-2xs text-accent disabled:opacity-40">
                <FontAwesomeIcon icon={faArrowRotateRight} className={refreshing ? "animate-spin" : ""} /> 再取得
              </button>
            )}
          </div>
        )}
        <StatusNote view={view} />

        {rec && (
          <dl className="divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
            <Row label="重み">{rec.weight ? formatRange(rec.weight) : null}</Row>
            <Row label="トリガー" mono>
              {rec.triggers?.length ? rec.triggers.join(", ") : null}
            </Row>
            <Row label="Steps">{formatRange(rec.steps)}</Row>
            <Row label="CFG">{formatRange(rec.cfg)}</Row>
            <Row label="Sampler">{rec.samplers.join(" / ") || null}</Row>
            <Row label="Scheduler">{rec.schedulers.map((s) => schedulerLabel(meta, s)).join(" / ") || null}</Row>
            <Row label="サイズ">{rec.sizes.map((s) => s.replace("x", "×")).join(" / ") || null}</Row>
            <Row label="Clip skip">{rec.clipSkip}</Row>
            <Row label="Hires fix">{rec.hires}</Row>
            <Row label="クオリティ" mono>
              {rec.quality}
            </Row>
            <Row label="ネガティブ" mono>
              {rec.negative}
            </Row>
            {rec.notes.length > 0 && (
              <Row label="注意">
                <ul className="list-disc space-y-0.5 pl-4">
                  {rec.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </Row>
            )}
          </dl>
        )}
        {rec && (rec.quality || rec.negative) && <p className="mt-2 px-1 text-2xs text-muted">プロンプト欄で /quality・/negative と打つと補完に出ます</p>}

        {samples.length > 0 && (
          <>
            <div className="mt-5 mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                作例 ({samples.length})
                {samples.some((s) => s.by) && <span className="ml-1.5 text-2xs font-normal text-muted">@ はほかの人の投稿</span>}
              </h3>
              {samples.some((s) => isR18(s.nsfwLevel)) && <R18Button value={r18} onChange={setR18} />}
            </div>
            <SampleGrid>
              {samples.map((s) => (
                <SampleTile key={s.url} sample={s} src={sampleImage(s, "thumb", entry?.imagesTriedAt)} r18={r18} by={s.by} accent={s.pinned} onClick={() => setSelected(s)} />
              ))}
            </SampleGrid>
          </>
        )}
      </Sheet>
      {selected && (
        <Sheet open={open} onClose={() => setSelected(null)} title="作例" aside={link}>
          <SampleDetail src={sampleImage(selected, "full", entry?.imagesTriedAt ?? 0)} onBack={() => setSelected(null)}>
            {selected.by && <p className="mt-3 text-2xs text-muted">@{selected.by} さんの投稿 (作者の作例ではありません)</p>}
            <SampleInfo sample={selected} useNote={useNote} meta={meta} onUse={(patch, skipped) => onUse(patch, skipped) && close()} />
          </SampleDetail>
        </Sheet>
      )}
    </>
  );
}

function StatusNote({ view }: { view: RecommendView | null }) {
  const note = (text: string, danger = false) => <p className={`mb-3 rounded-lg bg-surface2 px-3 py-2 text-xs leading-relaxed ${danger ? "text-danger" : ""}`}>{text}</p>;
  if (!view) return note("読み込み中…");
  switch (view.status) {
    case "pending":
      if (view.entry) return note("Civitai から取り直しています (作例の画像の保存も)。ほかのモデルの順番待ちで少しかかることがあります。いまは前に取ったものを出しています");
      return note("Civitai から取得中です。ほかのモデルの順番待ちや、ファイルのハッシュの計算 (付随ファイルの無いモデル) で少しかかります");
    case "none":
      return note("Civitai にこのモデルが見つかりませんでした (ファイルのハッシュで探しています)");
    case "gone":
      return note(view.entry?.samples.length || view.entry?.rec ? "Civitai からこのモデルが消えています (前に取った推奨と作例を出しています)" : "Civitai からこのモデルが消えています");
    case "no-llm":
      return note("Groq の API キーが無いので、推奨設定は読み取っていません (作例だけ)。環境変数 GROQ_API_KEY か config.json の groqApiKey に入れてください");
    case "error":
      return note(`取得できませんでした: ${view.entry?.error ?? view.error ?? ""} (1 時間後に自動で取り直します。前に取ったものがあればそれを出しています)`, true);
    default:
      return view.entry?.rec && Object.values(view.entry.rec).every((v) => v === null || (Array.isArray(v) && !v.length)) ? note("説明文と作例に推奨設定が見つかりませんでした") : null;
  }
}

function Row({ label, mono = false, children }: { label: string; mono?: boolean; children: ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="flex gap-3 px-3 py-2.5">
      <dt className="w-20 flex-none text-xs text-muted">{label}</dt>
      <dd className={`min-w-0 flex-1 break-words ${mono ? "font-mono text-xs" : "text-sm"}`}>{children}</dd>
    </div>
  );
}
