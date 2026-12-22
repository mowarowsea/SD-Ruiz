import { useEffect, useRef } from "react";

/**
 * 画面に重ねて開くもの (シート・画像ビューア) の閉じ方をそろえる。
 * 「戻る」と Esc で、いちばん上の 1 枚だけを閉じる。開いている間は背景をスクロールさせない。
 *
 * 履歴には重なりの深さを積む (`history.state.layer`)。ボタンなどで閉じたときは、積んだ分を後から戻す。
 * 使う側は open を変えるだけでよく、履歴に触らない
 */
type Win = Pick<Window, "history" | "addEventListener">;

export function createLayers(win: Win, onCount: (n: number) => void = () => {}) {
  const layers: { close: () => void }[] = [];
  /** いま履歴に積んである深さ */
  let depth = 0;
  /** 自分で頼んだ history.go の popstate を待っている */
  let waiting = false;
  let queued = false;
  const { history } = win;
  // 閉じたときに、ブラウザが開く前のスクロール位置へ勝手に戻さないように (生成画面へ移りながら閉じることがある)
  history.scrollRestoration = "manual";
  // 開いたまま再読み込みすると深さだけが残る。何も開いていないので 0 から数え直す
  if (history.state?.layer) history.replaceState({ ...history.state, layer: 0 }, "");

  const sync = () => {
    queued = false;
    if (waiting) return;
    if (layers.length < depth) {
      waiting = true;
      history.go(layers.length - depth);
    }
    while (layers.length > depth) history.pushState({ layer: ++depth }, "");
  };
  // 閉じるのと開くのが同時に起きたときに、履歴を行き来しないようまとめて合わせる
  const changed = () => {
    onCount(layers.length);
    if (queued) return;
    queued = true;
    queueMicrotask(sync);
  };

  win.addEventListener("popstate", (e) => {
    depth = Number((e as PopStateEvent).state?.layer) || 0;
    if (waiting) {
      waiting = false;
      sync();
      return;
    }
    // 「戻る」。深さを超えた分を上から閉じる
    for (const l of layers.slice(depth).reverse()) l.close();
    // 「進む」で、もう無いものの深さへ来たら元へ戻す
    if (layers.length < depth) sync();
  });
  win.addEventListener("keydown", (e) => {
    const k = e as KeyboardEvent;
    if (k.key === "Escape" && !k.isComposing && !k.defaultPrevented) layers.at(-1)?.close();
  });

  return {
    /** 開いた。返り値は、閉じたときに呼ぶ */
    open(close: () => void) {
      const layer = { close };
      layers.push(layer);
      changed();
      return () => {
        layers.splice(layers.indexOf(layer), 1);
        changed();
      };
    },
  };
}

let shared: ReturnType<typeof createLayers> | null = null;

/** 開いている間、重なりの 1 枚として扱う。onClose は「戻る」と Esc でも呼ばれる */
export function useLayer(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    shared ??= createLayers(window, (n) => void (document.body.style.overflow = n ? "hidden" : ""));
    return shared.open(() => close.current());
  }, [open]);
}
