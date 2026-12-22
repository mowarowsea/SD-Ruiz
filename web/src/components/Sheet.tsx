import { type ReactNode, useEffect } from "react";

/** 開いているシートの数。重ねて開いたシートを 1 枚閉じても、下のシートがある間は背景をスクロールさせない */
let openSheets = 0;

/** 下からせり上がるシート。背景タップか Esc で閉じる。wide なら幅の広い画面で本文と同じ幅まで広げる */
export function Sheet({ open, onClose, title, aside, wide = false, children }: { open: boolean; onClose: () => void; title: string; aside?: ReactNode; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    openSheets++;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      if (--openSheets === 0) document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div className={`absolute inset-x-0 bottom-0 top-14 mx-auto flex flex-col rounded-t-3xl border-t border-line bg-bg px-4 pt-2.5 ${wide ? "max-w-(--w-main)" : "max-w-xl"}`}>
        <button className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" onClick={onClose} aria-label="閉じる" />
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          {aside && <span className="text-xs text-muted">{aside}</span>}
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}
