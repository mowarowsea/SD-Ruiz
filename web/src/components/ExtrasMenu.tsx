import { faBroom, faCubes, faEllipsisVertical, faHeartPulse, faLanguage, faShuffle } from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { Tab } from "./BottomNav";
import { MenuItem, PopMenu } from "./PopMenu";

const extras: { id: Tab; icon: IconDefinition; label: string }[] = [
  { id: "models", icon: faCubes, label: "モデルの設定" },
  { id: "cleanup", icon: faBroom, label: "ゴミ整理" },
  { id: "wildcards", icon: faShuffle, label: "ワイルドカード" },
  { id: "translations", icon: faLanguage, label: "タグの訳" },
  { id: "forge", icon: faHeartPulse, label: "Forge 起動・診断" },
];

/** 画面右上のメニュー。たまに使うおまけ機能を開く */
export function ExtrasMenu({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const active = !!menu || extras.some((it) => it.id === tab);
  return (
    <>
      <button
        onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}
        aria-label="メニュー"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        className={`grid size-11 place-items-center text-lg ${active ? "text-accent" : "text-muted"}`}
      >
        <FontAwesomeIcon icon={faEllipsisVertical} />
      </button>
      {/* 帯の backdrop-filter の中では fixed が画面でなく帯を基準にするので、外に出す */}
      {menu &&
        createPortal(
          <PopMenu anchor={menu} onClose={() => setMenu(null)} width={220}>
            {extras.map((it) => (
              <MenuItem
                key={it.id}
                active={tab === it.id}
                onClick={() => {
                  setMenu(null);
                  onChange(it.id);
                }}
              >
                <FontAwesomeIcon icon={it.icon} className="w-4 text-accent" />
                {it.label}
              </MenuItem>
            ))}
          </PopMenu>,
          document.body,
        )}
    </>
  );
}
