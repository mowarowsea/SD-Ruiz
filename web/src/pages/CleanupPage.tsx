import { faCube, faImage, faRotateLeft, faShuffle, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useCallback, useEffect, useState } from "react";
import { api, type CleanupPreview, formatBytes, type TrashItem, type TrashList } from "../api";
import { Heading } from "../components/Heading";

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

type Group = "image" | "model" | "wildcard";
const groups: { id: Group; label: string }[] = [
  { id: "image", label: "画像" },
  { id: "model", label: "モデル" },
  { id: "wildcard", label: "ワイルドカード" },
];
const groupOf = (i: TrashItem): Group => (i.kind === "checkpoint" || i.kind === "lora" ? "model" : i.kind);

const formatAt = (at: number | null) => {
  if (at === null) return null;
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * ゴミ整理: タグの付いていない grid と画像をまとめてゴミ箱フォルダへ移す。ゴミ箱の中身 (画像・モデル・ワイルドカード) を
 * 種類ごとに完全に削除するか、元の場所へ戻す
 */
export function CleanupPage() {
  const [keepToday, setKeepToday] = useState(true);
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [trash, setTrash] = useState<TrashList | null>(null);
  const [group, setGroup] = useState<Group>("image");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const keepSince = () => (keepToday ? startOfToday() : Date.now());

  const refresh = useCallback(async () => {
    setPreview(null);
    try {
      const [p, t] = await Promise.all([api.cleanupPreview(keepToday ? startOfToday() : Date.now()), api.trash()]);
      setPreview(p);
      setTrash(t);
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    }
  }, [keepToday]);
  useEffect(() => void refresh(), [refresh]);

  const act = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setMessage(null);
    try {
      setMessage({ text: await fn() });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const run = () => {
    if (!preview || !confirm(`タグの付いていない grid ${preview.grids.toLocaleString()} 枚と画像 ${preview.images.toLocaleString()} 枚をゴミ箱フォルダへ移します。よろしいですか？`)) return;
    void act("移動中…", async () => {
      const r = await api.cleanupRun(keepSince());
      return `${r.moved.toLocaleString()} 件 (${formatBytes(r.bytes)}) をゴミ箱フォルダへ移しました`;
    });
  };

  const migrate = () => {
    if (!preview || !confirm(`タグ付きの grid ${preview.taggedGrids} 枚と画像 ${preview.taggedImages} 枚を、元画像ごと保管庫へ移します。よろしいですか？`)) return;
    void act("移動中…", async () => `${(await api.migrateTagged()).moved.toLocaleString()} 件を保管庫へ移しました`);
  };

  const remove = (items: TrashItem[], what: string) => {
    const bytes = items.reduce((s, i) => s + i.bytes, 0);
    if (!items.length || !confirm(`${what} (${formatBytes(bytes)}) を完全に削除します。元に戻せません。よろしいですか？`)) return;
    void act("削除中…", async () => {
      const r = await api.deleteTrash(items.map((i) => i.id));
      return `${r.deleted.toLocaleString()} 件 (${formatBytes(r.bytes)}) を完全に削除しました`;
    });
  };

  const restore = (item: TrashItem) =>
    void act("戻しています…", async () => {
      const r = await api.restoreTrash([item.id]);
      if (r.failed.length) throw new Error(`${item.name} を戻せませんでした: ${r.failed[0].error}`);
      return `${item.name} を元の場所へ戻しました`;
    });

  const emptyAll = () => {
    if (!trash) return;
    const files = trash.items.reduce((s, i) => s + i.files, 0) + trash.other.files;
    const bytes = trash.items.reduce((s, i) => s + i.bytes, 0) + trash.other.bytes;
    if (!confirm(`ゴミ箱フォルダの ${files.toLocaleString()} 件 (${formatBytes(bytes)}) を全部、完全に削除します。元に戻せません。よろしいですか？`)) return;
    void act("削除中…", async () => {
      await api.emptyTrash();
      return "ゴミ箱を空にしました";
    });
  };

  const shown = trash?.items.filter((i) => groupOf(i) === group) ?? [];
  const label = groups.find((g) => g.id === group)!.label;

  return (
    <div className="pb-24">
      <Heading
        as="h1"
        info="タグの付いていない grid と画像を、まとめてゴミ箱フォルダへ移します。タグを付けたもの (Like / useful / temp など) は保管庫 (Saved) にあるので対象外です。ゴミ箱フォルダには、ギャラリー・モデル・ワイルドカードで削除したものが入ります。完全に削除するまでは元の場所へ戻せます。"
      >
        ゴミ整理
      </Heading>

      {preview && preview.taggedGrids + preview.taggedImages > 0 && (
        <section className="mb-4 rounded-2xl border border-accent/50 bg-surface p-4">
          <Heading info="保管庫を使う前に IIB でタグを付けたものが、出力フォルダに残っています。grid は元画像ごと、タグも付けたまま保管庫へ移せます。">
            出力フォルダに残っているタグ付き
          </Heading>
          <p className="mb-3 text-sm">
            grid {preview.taggedGrids} 枚 · 画像 {preview.taggedImages} 枚
          </p>
          <button onClick={migrate} disabled={!!busy} className="w-full rounded-xl border border-accent py-2.5 text-sm text-accent disabled:opacity-40">
            保管庫へ移す
          </button>
        </section>
      )}

      <section className="mb-4 rounded-2xl border border-line bg-surface p-4">
        <Heading info="タグの付いていない grid と画像を、元画像ごとゴミ箱フォルダへ移します。">タグなしの画像を片付ける</Heading>
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={keepToday} onChange={(e) => setKeepToday(e.target.checked)} className="size-4 accent-[#c99bab]" />
          今日の分は残す
        </label>
        {preview ? (
          <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt>移す grid</dt>
            <dd>{preview.grids.toLocaleString()} 枚</dd>
            <dt>移す画像</dt>
            <dd>{preview.images.toLocaleString()} 枚</dd>
            <dt>合計</dt>
            <dd>{formatBytes(preview.bytes)}</dd>
          </dl>
        ) : (
          <p className="mb-4 text-sm">数えています…</p>
        )}
        <button onClick={run} disabled={!preview || !!busy || preview.grids + preview.images === 0} className="w-full rounded-xl bg-accent py-2.5 text-sm text-accent-ink disabled:opacity-40">
          {busy ?? "ゴミ箱フォルダへ移す"}
        </button>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4">
        <Heading info={`場所: ${trash?.dir ?? "…"}\n「戻す」で元の場所へ戻します (同じ名前があるときは戻しません)。ゴミ箱のアイコンで完全に削除します。`}>ゴミ箱フォルダ</Heading>

        <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-surface2 p-1">
          {groups.map((g) => {
            const items = trash?.items.filter((i) => groupOf(i) === g.id) ?? [];
            return (
              <button key={g.id} onClick={() => setGroup(g.id)} className={`rounded-lg py-1.5 text-xs ${group === g.id ? "bg-surface text-accent shadow-sm" : "text-muted"}`}>
                {g.label}
                <span className="block text-[10px]">{trash ? `${items.length} · ${formatBytes(items.reduce((s, i) => s + i.bytes, 0))}` : "…"}</span>
              </button>
            );
          })}
        </div>

        {!trash ? (
          <p className="py-4 text-center text-sm text-muted">読み込んでいます…</p>
        ) : shown.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">{label}はありません</p>
        ) : (
          <ul className="mb-3 divide-y divide-line">
            {shown.map((item) => (
              <TrashRow key={item.id} item={item} disabled={!!busy} onRestore={() => restore(item)} onDelete={() => remove([item], item.name)} />
            ))}
          </ul>
        )}

        {shown.length > 0 && (
          <button onClick={() => remove(shown, `${label} ${shown.length} 件`)} disabled={!!busy} className="mb-2 w-full rounded-xl border border-danger/60 py-2.5 text-sm text-danger disabled:opacity-40">
            {label}を全部、完全に削除
          </button>
        )}
        {trash && trash.other.files > 0 && (
          <p className="mb-2 text-xs text-muted">
            ほかに {trash.other.files.toLocaleString()} 件 ({formatBytes(trash.other.bytes)}) のファイルがあります (付随ファイルだけ残ったものなど)。「ゴミ箱を空にする」で消えます。
          </p>
        )}
        <button
          onClick={emptyAll}
          disabled={!trash || (!trash.items.length && !trash.other.files) || !!busy}
          className="w-full rounded-xl py-2 text-xs text-danger disabled:opacity-40"
        >
          ゴミ箱を空にする (全部を完全に削除)
        </button>
      </section>

      {message && <p className={`mt-3 text-sm break-words ${message.error ? "text-danger" : "text-accent"}`}>{message.text}</p>}
    </div>
  );
}

function TrashRow({ item, disabled, onRestore, onDelete }: { item: TrashItem; disabled: boolean; onRestore: () => void; onDelete: () => void }) {
  const [broken, setBroken] = useState(false);
  const icon = item.kind === "image" ? faImage : item.kind === "wildcard" ? faShuffle : faCube;
  const detail = [
    item.kind === "checkpoint" ? "Checkpoint" : item.kind === "lora" ? "LoRA" : item.kind === "image" ? `${item.label === "cleanup" ? "整理" : "削除"} · ${item.files.toLocaleString()} 枚` : null,
    formatBytes(item.bytes),
    formatAt(item.at),
  ].filter(Boolean);
  return (
    <li className="flex items-center gap-3 py-2">
      <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface2 text-muted">
        {item.preview && !broken ? (
          <img src={api.trashThumbUrl(item.id)} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
        ) : (
          <FontAwesomeIcon icon={icon} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{item.name}</p>
        <p className="truncate text-[11px] text-muted">{detail.join(" · ")}</p>
        {!item.restoreTo && <p className="text-[11px] text-danger">戻す先が分かりません</p>}
      </div>
      <button
        onClick={onRestore}
        disabled={disabled || !item.restoreTo}
        title={item.restoreTo ?? undefined}
        className="flex shrink-0 items-center gap-1 rounded-lg border border-accent/60 px-2.5 py-1.5 text-xs text-accent disabled:opacity-40"
      >
        <FontAwesomeIcon icon={faRotateLeft} />
        戻す
      </button>
      <button onClick={onDelete} disabled={disabled} aria-label="完全に削除" className="shrink-0 rounded-lg px-2 py-1.5 text-danger disabled:opacity-40">
        <FontAwesomeIcon icon={faTrashCan} />
      </button>
    </li>
  );
}
