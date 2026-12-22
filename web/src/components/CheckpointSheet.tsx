import { useMemo, useState } from "react";
import { baseLabel, type Model, modelFolder, modelLabel, type Prefs } from "../api";
import { ModelCard, ModelGrid } from "./ModelCard";
import { Sheet } from "./Sheet";
import { usePersistentState } from "../hooks";
import { confirmDeleteModel, DeleteModeButton, FilterChips, RefreshButton, SortButton, type SortBy, sortItems } from "./Thumb";

type Filter = "all" | "fav" | "recent" | `folder:${string}`;

/** Checkpoint 選択。プレビューつきのカードを並べる。削除モードではタップで (確認してから) 削除する。(i) でそのモデルの推奨と作例を開く */
export function CheckpointSheet({
  open,
  onClose,
  models,
  value,
  prefs,
  onSelect,
  onFavorite,
  onDeleted,
  onRefresh,
  onRecommend,
}: {
  open: boolean;
  onClose: () => void;
  models: Model[];
  value: string;
  prefs: Prefs | null;
  onSelect: (title: string) => void;
  onFavorite: (title: string, on: boolean) => void;
  onDeleted: (title: string) => void;
  /** Forge に読み直してもらい、一覧を取り直す */
  onRefresh: () => Promise<void>;
  /** そのモデルの推奨と作例を開く */
  onRecommend: (title: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = usePersistentState("ruiz.sort.checkpoint", { by: "mtime" as SortBy });
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setDeleting(false);
    setError(null);
    onClose();
  };
  const favs = new Set(prefs?.favoriteCheckpoints ?? []);
  const recent = prefs?.recentCheckpoints ?? [];

  const folders = useMemo(() => [...new Set(models.map((m) => modelFolder(m.title)))].filter(Boolean).sort(), [models]);
  const chips = [
    { id: "all" as Filter, label: "すべて" },
    { id: "fav" as Filter, label: "★ お気に入り" },
    { id: "recent" as Filter, label: "最近" },
    ...folders.map((f) => ({ id: `folder:${f}` as Filter, label: f })),
  ];

  const shown = useMemo(() => {
    const q = query.toLowerCase();
    let list = models.filter((m) => m.title.toLowerCase().includes(q));
    if (filter === "fav") list = list.filter((m) => favs.has(m.title));
    else if (filter === "recent") list = recent.map((t) => list.find((m) => m.title === t)).filter((m): m is Model => !!m);
    else if (filter.startsWith("folder:")) list = list.filter((m) => modelFolder(m.title) === filter.slice(7));
    if (filter !== "recent") list = sortItems(list, sort.by, (m) => modelLabel(m.title));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, query, filter, prefs, sort.by]);

  return (
    <Sheet
      open={open}
      onClose={close}
      title="Checkpoint"
      aside={
        <span className="flex items-center gap-2">
          {models.length} models
          <RefreshButton
            onRefresh={() =>
              onRefresh().then(
                () => setError(null),
                (e) => setError((e as Error).message),
              )
            }
          />
          <DeleteModeButton on={deleting} onChange={setDeleting} />
        </span>
      }
    >
      <div className="flex gap-2">
        <input className="field min-w-0 flex-1 text-sm" placeholder="🔍 モデルを検索" value={query} onChange={(e) => setQuery(e.target.value)} />
        <SortButton value={sort.by} onChange={(by) => setSort({ by })} />
      </div>
      <FilterChips items={chips} value={filter} onChange={setFilter} />
      {error && <p className="mb-3 text-xs break-words text-danger">{error}</p>}
      <ModelGrid>
        {shown.map((m) => (
          <ModelCard
            key={m.title}
            kind="checkpoint"
            id={m.title}
            preview={m.preview}
            base={baseLabel(m.base)}
            name={modelLabel(m.title)}
            folder={modelFolder(m.title)}
            selected={m.title === value}
            deleting={deleting}
            favorite={favs.has(m.title)}
            onClick={async () => {
              if (!deleting) {
                onSelect(m.title);
                close();
              } else if (await confirmDeleteModel("checkpoint", m.title, setError)) {
                setError(null);
                onDeleted(m.title);
              }
            }}
            onFavorite={(on) => onFavorite(m.title, on)}
            onRecommend={() => onRecommend(m.title)}
          />
        ))}
      </ModelGrid>
      {shown.length === 0 && <p className="py-8 text-center text-sm text-muted">{filter === "fav" ? "お気に入りはまだありません" : "見つかりません"}</p>}
    </Sheet>
  );
}
