import type { ReactNode } from "react";
import { useLayer } from "../layers";

/**
 * 下からせり上がるシート。モーダルは全部これを土台にする (幅の広い画面では本文と同じ幅)。
 * 枠の外のタップ・上のつまみ・「戻る」・Esc のどれでも、いちばん上の 1 枚だけが閉じる。
 * 重ねるときは下のシートを開いたままにする (閉じたときに、探していた場所へそのまま戻れるように)
 */
export function Sheet({ open, onClose, title, aside, children }: { open: boolean; onClose: () => void; title: string; aside?: ReactNode; children: ReactNode }) {
  useLayer(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 select-text" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 top-14 mx-auto flex max-w-(--w-main) flex-col rounded-t-3xl border-t border-line bg-bg px-4 pt-2.5">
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
