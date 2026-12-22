import { faArrowUpRightFromSquare, faChevronLeft } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type ReactNode, useSyncExternalStore } from "react";
import type { GenerateParams, Meta, Sample } from "../api";
import { sampleParams } from "../recommend";
import { PromptEditor } from "./PromptEditor";

// 「推奨と作例」の作例と、Civitai ブラウザの投稿で共通の部品

/** R18 (nsfwLevel: 4 R / 8 X / 16 XXX) */
export const isR18 = (nsfwLevel: number) => nsfwLevel >= 4;

const r18Key = "ruiz.samples";
const r18Listeners = new Set<() => void>();
let r18Shown = false;
try {
  r18Shown = JSON.parse(localStorage.getItem(r18Key) ?? "{}")?.r18 === true;
} catch {
  /* 読めなければ隠す */
}
const setR18 = (v: boolean) => {
  r18Shown = v;
  try {
    localStorage.setItem(r18Key, JSON.stringify({ r18: v }));
  } catch {
    /* 保存できなくても動作は続ける */
  }
  for (const f of r18Listeners) f();
};
const subscribeR18 = (f: () => void) => {
  r18Listeners.add(f);
  return () => void r18Listeners.delete(f);
};

/** R18 をぼかさずに出すか。端末ごとに覚える。画面は切り替えても残るので、どこで変えても全部の画面にすぐ効くよう 1 つの値を共有する */
export function useR18() {
  return [useSyncExternalStore(subscribeR18, () => r18Shown), setR18] as const;
}

export function R18Button({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!value)} aria-pressed={value} className={`rounded-full border px-2.5 py-1 text-2xs ${value ? "border-accent text-accent" : "border-line text-muted"}`}>
      R18 を表示
    </button>
  );
}

export function CivitaiLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="text-accent">
      Civitai <FontAwesomeIcon icon={faArrowUpRightFromSquare} className="text-2xs" />
    </a>
  );
}

/** 親いっぱいに出す画像。R18 は、表示する設定でなければぼかす */
export function BlurImg({ src, nsfwLevel, r18 }: { src: string; nsfwLevel: number; r18: boolean }) {
  const hide = isR18(nsfwLevel) && !r18;
  return (
    <>
      <img src={src} alt="" loading="lazy" decoding="async" className={`size-full object-cover ${hide ? "scale-110 blur-xl" : ""}`} />
      {hide && <span className="absolute inset-0 grid place-items-center text-xs text-white/80">R18</span>}
    </>
  );
}

/** 画像の一覧。スマホは 2 列、幅の広い画面は 4 列 */
export function SampleGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{children}</div>;
}

/** 一覧の 1 枚。by は投稿者 (accent なら目立たせる) */
export function SampleTile({ sample, src, r18, by, accent = false, onClick }: { sample: Pick<Sample, "width" | "height" | "nsfwLevel" | "noInfo">; src: string; r18: boolean; by?: string | null; accent?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="relative overflow-hidden rounded-xl bg-surface2" style={{ aspectRatio: sample.width && sample.height ? `${sample.width} / ${sample.height}` : "2 / 3" }}>
      <BlurImg src={src} nsfwLevel={sample.nsfwLevel} r18={r18} />
      {(sample.noInfo || by) && (
        <span className={`absolute bottom-1.5 left-1.5 max-w-[calc(100%-12px)] truncate rounded-md px-1.5 py-0.5 text-2xs ${accent ? "bg-accent text-accent-ink" : "bg-black/60 text-white/90"}`}>
          {[by && `@${by}`, sample.noInfo && "生成情報なし"].filter(Boolean).join(" · ")}
        </span>
      )}
    </button>
  );
}

/** 画像と、その説明 (プロンプトなど)。幅の広い画面では横に並べる。wideOnly なら、スマホでは画像を出さない */
export function ImageWithInfo({ src, wideOnly = false, children }: { src: string; wideOnly?: boolean; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-2 sm:items-start sm:gap-5">
      <img src={src} alt="" className={`mx-auto max-h-[50vh] rounded-xl object-contain sm:sticky sm:top-0 sm:max-h-[75vh] ${wideOnly ? "hidden sm:block" : ""}`} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** 一覧から 1 枚を開いた中身 */
export function SampleDetail({ src, onBack, children }: { src: string; onBack: () => void; children: ReactNode }) {
  return (
    <>
      <button onClick={onBack} className="mb-3 text-xs text-accent">
        <FontAwesomeIcon icon={faChevronLeft} /> 一覧へ
      </button>
      <ImageWithInfo src={src}>{children}</ImageWithInfo>
    </>
  );
}

/** 生成情報と、生成画面に入れるボタン。生成情報が無ければその旨だけ */
export function SampleInfo({ sample, useNote, meta, onUse }: { sample: Sample; useNote?: string; meta: Meta | null; onUse: (patch: Partial<GenerateParams>, skipped: string[]) => void }) {
  if (sample.noInfo) return <p className="mt-3 rounded-lg bg-surface2 px-3 py-2 text-xs leading-relaxed">この画像には生成情報 (プロンプトや設定) が付いていないので、見るだけです</p>;
  const params = [
    sample.width && `${sample.width}×${sample.height}`,
    sample.steps !== null && `${sample.steps}st`,
    sample.cfg !== null && `CFG ${sample.cfg}`,
    sample.sampler,
    sample.scheduler,
    sample.clipSkip !== null && `Clip skip ${sample.clipSkip}`,
    sample.seed !== null && `Seed ${sample.seed}`,
  ].filter(Boolean);
  const prompts = { prompt: sample.prompt, negative: sample.negative };
  return (
    <>
      <p className="mt-3 font-mono text-2xs text-muted">{params.join(" · ")}</p>
      <div className="mt-3 mb-1.5 text-2xs tracking-wider text-muted uppercase">Prompt</div>
      <PromptEditor value={sample.prompt} readOnly copyable />
      {sample.negative && (
        <>
          <div className="mt-3 mb-1.5 text-2xs tracking-wider text-muted uppercase">Negative</div>
          <PromptEditor value={sample.negative} readOnly copyable />
        </>
      )}
      <div className="mt-4 flex gap-2">
        <button onClick={() => onUse(prompts, [])} className="flex-1 rounded-2xl border border-accent py-3 text-sm font-semibold text-accent">
          プロンプトを使う
        </button>
        <button
          onClick={() => {
            const { patch, skipped } = sampleParams(meta, sample);
            onUse({ ...prompts, ...patch }, skipped);
          }}
          className="flex-1 rounded-2xl bg-accent py-3 text-sm font-semibold text-accent-ink"
        >
          設定も使う
        </button>
      </div>
      <p className="mt-2 text-2xs text-muted">
        いまの Prompt / Negative を上書きします (Seed は変えません)
        {useNote && `。${useNote}`}
      </p>
    </>
  );
}
