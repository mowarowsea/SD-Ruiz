import { faImages, faWandMagicSparkles } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ReactNode } from "react";
import { CivitaiMark } from "./CivitaiMark";

/** 画面。よく使う 3 つは下部ナビ、cleanup などのおまけ機能は右上のメニュー (ExtrasMenu) から開く */
export type Tab = "generate" | "gallery" | "civitai" | "models" | "cleanup" | "wildcards" | "translations" | "forge";
export const tabs: Tab[] = ["generate", "gallery", "civitai", "models", "cleanup", "wildcards", "translations", "forge"];

const main: { id: Tab; icon: ReactNode; label: string }[] = [
  { id: "generate", icon: <FontAwesomeIcon icon={faWandMagicSparkles} className="text-base" />, label: "生成" },
  { id: "gallery", icon: <FontAwesomeIcon icon={faImages} className="text-base" />, label: "ギャラリー" },
  { id: "civitai", icon: <CivitaiMark className="size-4 scale-120" />, label: "Civitai" },
];

export function BottomNav({ tab, onChange, hidden }: { tab: Tab; onChange: (t: Tab) => void; hidden: boolean }) {
  return (
    <nav hidden={hidden} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex h-12 max-w-xl">
        {main.map((it) => (
          <button
            key={it.id}
            onClick={() => onChange(it.id)}
            className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-2xs leading-none ${tab === it.id ? "text-accent" : "text-muted"}`}
          >
            {it.icon}
            {it.label}
          </button>
        ))}
      </div>
    </nav>
  );
}
