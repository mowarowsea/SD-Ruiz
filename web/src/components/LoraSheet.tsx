import { useEffect, useMemo, useState } from "react";
import { baseLabel, forgetLora, type Lora, loadLoras, type Prefs, reloadLoras } from "../api";
import { ModelCard, ModelGrid } from "./ModelCard";
import { Sheet } from "./Sheet";
import { usePersistentState } from "../hooks";
import { confirmDeleteModel, DeleteModeButton, FilterChips, RefreshButton, SortButton, type SortBy, sortItems } from "./Thumb";

type Filter = "all" | "fav" | "used" | `folder:${string}`;

/**
 * LoRA 選択。タップでプロンプトに足す / 外す (続けて何個でも選べるよう、シートは開いたまま)。削除モードではタップで削除する。
 * 今のモデルに合うもの (ベースモデルの構造が同じもの。どちらかが分からなければ合うことにする) だけを出す。(i) でその LoRA の推奨と作例を開く
 */
export function LoraSheet({
  open,
  onClose,
  used,
  arch,
  family,
  prefs,
  onToggle,
  onFavorite,
  onDeleted,
  onRecommend,
}: {
  open: boolean;
  onClose: () => void;
  /** プロンプトで使用中の LoRA 名 */
  used: Set<string>;
  /** 今のモデルの構造 ("sdxl" / "anima" ...) とベースモデル名 */
  arch: string | null;
  family: string | null;
  prefs: Prefs | null;
  onToggle: (lora: Lora) => void;
  onFavorite: (name: string, on: boolean) => void;
  onDeleted: (name: string) => void;
  /** その LoRA の推奨と作例を開く */
  onRecommend: (name: string) => void;
}) {
  const [loras, setLoras] = useState<Lora[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = usePersistentState("ruiz.sort.lora", { by: "mtime" as SortBy });
  const favs = new Set(prefs?.favoriteLoras ?? []);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const close = () => {
    setDeleting(false);
    setDeleteError(null);
    onClose();
  };
  const remove = async (l: Lora) => {
    if (!(await confirmDeleteModel("lora", l.name, setDeleteError))) return;
    setDeleteError(null);
    forgetLora(l.name);
    setLoras((ls) => ls && ls.filter((x) => x.name !== l.name));
    onDeleted(l.name);
  };

  useEffect(() => {
    if (open && !loras) loadLoras().then(setLoras, (e) => setError((e as Error).message));
  }, [open, loras]);

  const fits = useMemo(() => (loras ?? []).filter((l) => !arch || !l.arch || l.arch === arch), [loras, arch]);
  const hidden = (loras?.length ?? 0) - fits.length;
  const folders = useMemo(() => [...new Set(fits.map((l) => l.folder))].filter(Boolean).sort(), [fits]);
  const chips = [
    { id: "all" as Filter, label: "すべて" },
    { id: "fav" as Filter, label: "★ お気に入り" },
    { id: "used" as Filter, label: `使用中 ${used.size || ""}`.trim() },
    ...folders.map((f) => ({ id: `folder:${f}` as Filter, label: f })),
  ];

  const q = query.toLowerCase();
  const filtered = fits.filter(
    (l) =>
      (l.name.toLowerCase().includes(q) || l.alias.toLowerCase().includes(q) || l.trainedWords.some((w) => w.toLowerCase().includes(q))) &&
      (filter === "all" || (filter === "fav" && favs.has(l.name)) || (filter === "used" && used.has(l.name)) || (filter.startsWith("folder:") && l.folder === filter.slice(7))),
  );
  const shown = sortItems(filtered, sort.by, (l) => l.name);

  return (
    <Sheet
      open={open}
      onClose={close}
      title="LoRA"
      aside={
        <span className="flex items-center gap-2">
          {loras && `${fits.length} LoRA`}
          <RefreshButton
            onRefresh={() =>
              reloadLoras().then(
                (ls) => {
                  setLoras(ls);
                  setError(null);
                  setDeleteError(null);
                },
                (e) => setDeleteError((e as Error).message),
              )
            }
          />
          <DeleteModeButton on={deleting} onChange={setDeleting} />
        </span>
      }
    >
      <div className="flex gap-2">
        <input className="field min-w-0 flex-1 text-sm" placeholder="🔍 名前・トリガーワードで検索" value={query} onChange={(e) => setQuery(e.target.value)} />
        <SortButton value={sort.by} onChange={(by) => setSort({ by })} />
      </div>
      <FilterChips items={chips} value={filter} onChange={setFilter} />
      {error && <p className="py-4 text-sm text-danger">{error}</p>}
      {hidden > 0 && (
        <p className="mb-2 text-2xs text-muted">
          {family ?? "このモデル"} に合わない {hidden} 件は出していません
        </p>
      )}
      {deleteError && <p className="mb-3 text-xs break-words text-danger">{deleteError}</p>}
      {!loras && !error && <p className="py-8 text-center text-sm text-muted">読み込み中…</p>}
      <ModelGrid>
        {shown.map((l) => (
          <ModelCard
            key={l.name}
            kind="lora"
            id={l.name}
            preview={l.preview}
            base={baseLabel(l.base)}
            name={l.name}
            folder={l.folder || "/"}
            note={l.trainedWords.join(", ")}
            selected={used.has(l.name)}
            check
            deleting={deleting}
            favorite={favs.has(l.name)}
            onClick={() => (deleting ? remove(l) : onToggle(l))}
            onFavorite={(on) => onFavorite(l.name, on)}
            onRecommend={() => onRecommend(l.name)}
          />
        ))}
      </ModelGrid>
      {loras && shown.length === 0 && <p className="py-8 text-center text-sm text-muted">{filter === "fav" ? "お気に入りはまだありません" : "見つかりません"}</p>}
    </Sheet>
  );
}
