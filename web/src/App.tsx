import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, type ForgeStatus, type GenerateParams, type Meta } from "./api";
import { defaultForm, toForm } from "./form";
import { BottomNav, type Tab, tabs } from "./components/BottomNav";
import { ExtrasMenu } from "./components/ExtrasMenu";
import { useForgeStatus, useJob, usePersistentState, usePrefs, useTyping } from "./hooks";
import { GeneratePage } from "./pages/GeneratePage";
import { GalleryPage } from "./pages/GalleryPage";
import { CivitaiPage } from "./pages/CivitaiPage";
import { ModelSettingsPage } from "./pages/ModelSettingsPage";
import { CleanupPage } from "./pages/CleanupPage";
import { ForgePage } from "./pages/ForgePage";
import { TranslationsPage } from "./pages/TranslationsPage";
import { WildcardsPage } from "./pages/WildcardsPage";

export function App() {
  const [nav, setNav] = usePersistentState<{ tab: Tab }>("ruiz.nav", { tab: "generate" });
  // 前のバージョンで保存した、今は無い画面
  if (!tabs.includes(nav.tab)) nav.tab = "generate";
  const { status, starting, launcher, serverDown, refresh: refreshStatus } = useForgeStatus();
  // スマホで文字を打っている間は、下に浮かせているもの (下部ナビと生成ボタン) を隠す
  const typing = useTyping();
  const [meta, setMeta] = useState<Meta | null>(null);
  const jobState = useJob();
  const prefsState = usePrefs();
  const galleryOpened = useRef(false);
  if (nav.tab === "gallery") galleryOpened.current = true;
  // ワイルドカードも編集中の内容を失わないよう保持する
  const wildcardsOpened = useRef(false);
  if (nav.tab === "wildcards") wildcardsOpened.current = true;
  // Civitai は探している途中の一覧を失わないよう保持する
  const civitaiOpened = useRef(false);
  if (nav.tab === "civitai") civitaiOpened.current = true;
  const [startError, setStartError] = useState<string | null>(null);
  const startForge = () => {
    setStartError(null);
    api.forgeStart().then(refreshStatus, (e) => setStartError((e as Error).message));
  };
  const [form, setForm] = useState<GenerateParams>(defaultForm);

  // 開いたときは「最後に成功した生成」の設定に戻す (生成中ならその設定)。PC でもスマホでも同じ状態になる
  const restored = useRef(false);
  useEffect(() => {
    if (!jobState.loaded || restored.current) return;
    restored.current = true;
    const src = jobState.job?.status === "running" ? jobState.job.params : jobState.last?.params;
    if (src) setForm(toForm(src));
  }, [jobState]);

  // ギャラリーなどから設定を受け取って生成画面へ
  const applySettings = (p: Partial<GenerateParams>) => {
    setForm((f) => ({ ...f, ...p }));
    setNav({ tab: "generate" });
    scrollTo(0, 0);
  };

  // Civitai の投稿を生成画面へ。上書きの確認でやめたら false
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const applyPost = (p: Partial<GenerateParams>, skipped: string[]) => {
    if ((form.prompt.trim() || form.negative.trim()) && !confirm("いまの Prompt / Negative を投稿のもので上書きします")) return false;
    applySettings(p);
    setNotice({ text: skipped.length ? `投稿のプロンプトを入れました (そのまま使えないので変えなかった: ${skipped.join("、")})` : "投稿のプロンプトを入れました" });
    return true;
  };

  // Forge が使える状態になったらモデル一覧などを取りにいく
  useEffect(() => {
    if (status?.online && !meta) api.meta().then(setMeta).catch(() => {});
  }, [status, meta]);

  return (
    <>
      {/* 画面上の帯。地・高さ・ロゴの寸法は自作サービス共通 (theme.css の --hd-*)。
          iPhone の切り欠きの分は帯の地を上へ伸ばして埋める */}
      <header
        className="sticky top-0 z-30 border-b border-line pt-[env(safe-area-inset-top)]"
        style={{ background: "var(--hd-bg)", backdropFilter: "var(--hd-blur)", WebkitBackdropFilter: "var(--hd-blur)" }}
      >
        <div className="mx-auto flex max-w-(--w-main) items-center justify-between px-4" style={{ height: "var(--hd-h)" }}>
          <button
            onClick={() => (nav.tab === "generate" ? scrollTo(0, 0) : setNav({ tab: "generate" }))}
            aria-label="SD-Ruiz (生成画面へ)"
            className="flex h-full items-center gap-2 font-serif leading-none tracking-wide"
            style={{ fontSize: "var(--hd-name)" }}
          >
            <img src="/favicon.svg" alt="" width={28} height={28} className="block" style={{ width: "var(--hd-mark)", height: "var(--hd-mark)" }} />
            <span>
              SD-Ru<span className="text-accent">i</span>z
            </span>
          </button>
          <div className="-mr-3 flex items-center gap-1">
            <ForgeBadge status={status} serverDown={serverDown} />
            <ExtrasMenu tab={nav.tab} onChange={(tab) => setNav({ tab })} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-(--w-main) px-4 pt-3">
        {serverDown ? (
          <Notice>SD-Ruiz サーバーに接続できません</Notice>
        ) : starting ? (
          <Notice tone="info">Forge を起動しています… (使えるようになるまで 1〜2 分)</Notice>
        ) : (
          status &&
          !status.online &&
          nav.tab !== "forge" && (
            <Notice
              actions={
                <>
                  {launcher && status.reason === "unreachable" && (
                    <button onClick={startForge} className="rounded-lg bg-danger px-3 py-1 text-ink">
                      起動
                    </button>
                  )}
                  <button onClick={() => setNav({ tab: "forge" })} className="rounded-lg border border-danger/60 px-3 py-1">
                    原因を見る
                  </button>
                </>
              }
            >
              {startError ?? forgeMessage(status)}
            </Notice>
          )
        )}
        {/* 生成とギャラリーは一度開いたら保持しておく (入力中の内容やスクロール位置を失わない) */}
        <div hidden={nav.tab !== "generate"}>
          <GeneratePage
            meta={meta}
            forge={status}
            form={form}
            setForm={setForm}
            jobState={jobState}
            prefsState={prefsState}
            typing={typing}
            active={nav.tab === "generate"}
            notice={notice}
            onCheckpointDeleted={(title) => setMeta((m) => m && { ...m, models: m.models.filter((x) => x.title !== title) })}
            onReloadCheckpoints={async () => {
              await api.refreshModels("checkpoint");
              setMeta(await api.meta());
            }}
          />
        </div>
        {(nav.tab === "gallery" || galleryOpened.current) && (
          <div hidden={nav.tab !== "gallery"}>
            <GalleryPage active={nav.tab === "gallery"} meta={meta} onUseSettings={applySettings} />
          </div>
        )}
        {(nav.tab === "civitai" || civitaiOpened.current) && (
          <div hidden={nav.tab !== "civitai"}>
            <CivitaiPage active={nav.tab === "civitai"} meta={meta} onUse={applyPost} />
          </div>
        )}
        {nav.tab === "cleanup" && <CleanupPage />}
        {(nav.tab === "wildcards" || wildcardsOpened.current) && (
          <div hidden={nav.tab !== "wildcards"}>
            <WildcardsPage />
          </div>
        )}
        {nav.tab === "translations" && <TranslationsPage />}
        {nav.tab === "models" && <ModelSettingsPage meta={meta} form={form} prefsState={prefsState} />}
        {nav.tab === "forge" && <ForgePage status={status} starting={starting} launcher={launcher} onChanged={refreshStatus} />}
      </main>

      <BottomNav tab={nav.tab} onChange={(tab) => setNav({ tab })} hidden={typing} />
    </>
  );
}

function ForgeBadge({ status, serverDown }: { status: ForgeStatus | null; serverDown: boolean }) {
  const color = serverDown || (status && !status.online) ? "bg-danger" : status?.online ? (status.busy ? "bg-accent" : "bg-ok") : "bg-muted";
  return (
    <div className="flex items-center gap-1.5 text-2xs text-muted">
      <span className={`size-2 rounded-full ${color}`} />
      Forge
    </div>
  );
}

function forgeMessage(status: Extract<ForgeStatus, { online: false }>) {
  return {
    unreachable: "Forge が起動していません",
    "api-disabled": "Forge は動いていますが API が無効です（--api を付けて再起動してください）",
    error: `Forge でエラーが発生しました: ${status.detail ?? ""}`,
  }[status.reason];
}

function Notice({ children, actions, tone = "error" }: { children: string; actions?: ReactNode; tone?: "error" | "info" }) {
  const color = tone === "error" ? "border-danger/40 bg-danger/10 text-danger" : "border-accent/40 bg-accent/10 text-accent";
  return (
    <div className={`mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${color}`}>
      <span className="min-w-0 flex-1">{children}</span>
      {actions && <div className="flex shrink-0 gap-1.5">{actions}</div>}
    </div>
  );
}
