import { faCircleInfo } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ReactNode } from "react";
import { BaseBadge, DeleteMark, Star, Thumb } from "./Thumb";

/** Checkpoint / LoRA のカードの並び。スマホは 2 列、幅の広い画面は 4 列 */
export function ModelGrid({ children }: { children: ReactNode }) {
  return <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{children}</ul>;
}

/** Checkpoint / LoRA のカード。check は選択中の印を出す (LoRA は何個も選ぶので、枠の色だけでは見落とす) */
export function ModelCard({
  kind,
  id,
  preview,
  base,
  name,
  folder,
  note,
  selected,
  check = false,
  deleting,
  favorite,
  onClick,
  onFavorite,
  onRecommend,
}: {
  kind: "checkpoint" | "lora";
  id: string;
  preview: boolean;
  base: string | null;
  name: string;
  folder: string;
  /** 名前の下に出す 1 行 (トリガーワード) */
  note?: string;
  selected: boolean;
  check?: boolean;
  deleting: boolean;
  favorite: boolean;
  onClick: () => void;
  onFavorite: (on: boolean) => void;
  onRecommend: () => void;
}) {
  return (
    <li className="relative">
      <button
        onClick={onClick}
        title={note ? `${name}\n${note}` : name}
        className={`relative block w-full overflow-hidden rounded-2xl border text-left ${deleting ? "border-danger/60" : selected ? "border-accent ring-1 ring-accent" : "border-line"}`}
      >
        <Thumb kind={kind} id={id} has={preview} className="aspect-[3/4] w-full" />
        {deleting && <DeleteMark className="absolute inset-0" />}
        {!deleting && selected && check && (
          <span className="absolute inset-0 grid place-items-center bg-accent/25">
            <span className="grid size-10 place-items-center rounded-full bg-accent text-lg text-accent-ink">✓</span>
          </span>
        )}
        <BaseBadge label={base} className="absolute top-2 left-2" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/60 to-transparent pt-6 pr-8 pb-2 pl-2.5">
          <div className="line-clamp-2 text-xs leading-tight font-semibold break-all text-white">{name}</div>
          <div className="truncate text-2xs text-white/55">{folder}</div>
          {note && <div className="truncate font-mono text-2xs text-white/70">{note}</div>}
        </div>
      </button>
      {/* ボタンの入れ子にならないよう、カードの外に重ねる */}
      {!deleting && <Star on={favorite} onClick={() => onFavorite(!favorite)} className="absolute top-0.5 right-0.5 drop-shadow" />}
      {!deleting && (
        <button aria-label="推奨と作例" onClick={onRecommend} className="absolute right-0.5 bottom-1 grid size-8 place-items-center text-sm text-white/70 drop-shadow">
          <FontAwesomeIcon icon={faCircleInfo} />
        </button>
      )}
    </li>
  );
}
