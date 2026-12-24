import { useState, useEffect } from "react";
import { tr } from "../i18n";
import { api, post, sizeLabel, errorText, copyLinks } from "../lib/storage";
import type { ShareTools } from "../hooks/useShares";
import "./publications.css";

export type Mode = "interactive" | "download" | "document";
export type Project = {
  id: string;
  key: string;
  url: string;
  renderMode: Mode;
  revision: number;
  version: string;
  status: string;
  expiresAt: number | null;
  requiresPassword: boolean;
};
export type FileRef = { key: string; etag: string; size: number };
type Snapshot = { version: string; created: number; entry: string; files: number; origins: string };
export type Detail = { latest: FileRef[]; share: Project; files: FileRef[]; versions: Snapshot[] };
export const base = "shares/publications";
const modes = {
  document: () => tr("静态文档", "Document"),
  interactive: () => tr("交互网页", "Interactive"),
  download: () => tr("直接下载", "Download"),
};
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const timestamp = (t: number) => new Date(t * 1000).toLocaleString();
export function Publications({ tools }: { tools: ShareTools }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="releases glass-chrome" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{tr("网页发布与版本管理", "Publish & manage versions")}</summary>
      {open && <Manager tools={tools} />}
    </details>
  );
}
function Manager({ tools }: { tools: ShareTools }) {
  const [items, setItems] = useState<Project[]>([]),
    [enabled, setEnabled] = useState(false),
    [detail, setDetail] = useState<Detail>();
  const [entry, setEntry] = useState<FileRef>(),
    [assets, setAssets] = useState<FileRef[]>([]);
  const [origins, setOrigins] = useState("");
  const [mode, setMode] = useState<Mode>("document"),
    [code, setCode] = useState(""),
    [clear, setClear] = useState(false),
    [days, setDays] = useState("");
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [suggest, setSuggest] = useState(false),
    [tick, setTick] = useState(0);
  const current = detail?.share;
  const notify = (e: unknown) => setMessage(errorText(e));
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  async function reload(id?: string) {
    const r = await api<{ enabled: boolean; items: Project[] }>(base);
    setEnabled(r.enabled);
    setItems(r.items);
    if (id) tools.refresh();
    const d = id ? await api<Detail>(base + "?id=" + id) : undefined;
    setDetail(d);
    const latest = d?.files.map((f) => d.latest.find((x) => x.key === f.key) ?? f) ?? [];
    setEntry(latest[0]);
    setAssets(latest.slice(1));
    setMode(d?.share.renderMode ?? "document");
    setOrigins(d ? JSON.parse(d.versions.find((v) => v.version === d.share.version)!.origins).join(" ") : "");
    setTick((t) => t + 1);
    setDays("");
    setCode("");
    setClear(false);
  }
  useEffect(() => {
    void run(() => reload());
  }, []);
  useEffect(() => {
    setSuggest(false);
    if (!entry || !/\.html?$/i.test(entry.key)) return;
    const ctrl = new AbortController();
    api<{ interactive: boolean }>(base + "/inspect?key=" + encodeURIComponent(entry.key), {
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!ctrl.signal.aborted) setSuggest(r.interactive);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [entry]);
  const access = {
    ...(code ? { password: code } : clear ? { password: null } : {}),
    ...(days === "never" ? { expiresAt: null } : days ? { expiresInDays: Number(days) } : {}),
  };
  async function change(data: object) {
    if (!current) return;
    await api(base + "/" + current.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, expectedRevision: current.revision }),
    });
    await reload(current.id);
    setMessage(tr("已更新，固定链接保持不变。", "Updated. URL unchanged."));
  }
  async function publish() {
    if (!entry) return;
    if (mode === "document") {
      const existing = tools.byKey.get(entry.key);
      tools.setEditing({ key: entry.key, name: entry.key.split("/").pop()!, share: existing });
      return;
    }
    const { share } = await post<{ share: Project }>(base, {
      key: entry.key,
      entryEtag: entry.etag,
      renderMode: mode,
      ...access,
      projectId: current?.id,
      expectedRevision: current?.revision,
      ...(mode === "interactive"
        ? {
            assets: assets.map(({ key, etag }) => ({ key, etag })),
            externalOrigins: origins.trim() ? origins.trim().split(/\s+/) : [],
          }
        : {}),
    });
    await reload(share.id);
    setMessage(
      tr("版本已保存。请检查下方状态并复制链接。", "Version saved. Check status and copy the link."),
    );
  }
  const replace = () => {
    setEntry(undefined);
    setAssets([]);
    setTick((t) => t + 1);
  };
  return (
    <fieldset disabled={busy}>
      <div className="pub-line">
        <select
          aria-label={tr("选择项目", "Project")}
          value={current?.id ?? ""}
          onChange={(e) => void run(() => reload(e.target.value))}
        >
          <option value="">{tr("新建发布", "New publication")}</option>
          {items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.key} · {p.status} · {p.id.slice(-6)}
            </option>
          ))}
        </select>
        <button onClick={() => void run(() => reload(current?.id))}>{tr("刷新", "Refresh")}</button>
      </div>
      {current && (
        <>
          <div className="pub-line">
            <a href={current.url} target="_blank" rel="noreferrer">
              {current.url}
            </a>
            <button
              onClick={() =>
                void run(async () => {
                  await copyLinks([current.url]);
                  tools.notify(tr("链接已复制", "Link copied"));
                })
              }
            >
              {tr("复制链接", "Copy link")}
            </button>
            <button
              onClick={() =>
                void run(() => change({ status: current.status === "revoked" ? "active" : "revoked" }))
              }
            >
              {current.status === "revoked" ? tr("恢复发布", "Restore") : tr("撤销发布", "Revoke")}
            </button>
          </div>
          <p>
            {current.status} ·{" "}
            {current.expiresAt ? timestamp(current.expiresAt) : tr("长期有效", "No expiry")} ·{" "}
            {current.requiresPassword ? tr("有提取码", "Protected") : tr("免密", "No passcode")}
          </p>
        </>
      )}
      <div className="pub-line">
        {(Object.keys(modes) as Mode[]).map((m) => (
          <button
            key={m}
            disabled={!!current || (!enabled && m !== "document")}
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
          >
            {modes[m]()}
          </button>
        ))}
      </div>
      {!enabled && (
        <p>
          {tr(
            "请先配置独立发布域名 PUBLISH_ORIGIN 或 PUBLISH_DOMAIN，以启用交互网页与直接下载。",
            "Configure PUBLISH_ORIGIN or PUBLISH_DOMAIN for interactive sites and direct downloads.",
          )}
        </p>
      )}
      <p>
        {tr(
          "先在文档区上传文件。选入口文件后，按需勾选同目录及子目录资源。",
          "Upload under Files, select an entry, then include only required assets.",
        )}
      </p>
      {detail && detail.files.some((f) => !detail.latest.find((x) => x.key === f.key)) && (
        <p>
          {tr(
            "有来源已移除，请重选或去掉缺失项，线上版本不受影响。",
            "Missing sources. Reselect before publishing. The live version is unchanged.",
          )}
        </p>
      )}
      {detail &&
        detail.files.some((f) => detail.latest.some((x) => x.key === f.key && x.etag !== f.etag)) && (
          <p>
            {tr(
              "检测到来源变更。发布前请核对下列最新文件。",
              "Sources changed. Review latest files before publishing.",
            )}
          </p>
        )}
      {entry && (
        <div className="pub-line">
          <b>{entry.key}</b>
          <button onClick={replace}>{tr("重选源文件", "Reselect sources")}</button>
        </div>
      )}
      {suggest && mode === "document" && (
        <p>
          {tr(
            "检测到脚本或交互元素。可信页面可选择交互网页，静态阅读会过滤脚本。",
            "Interactive elements detected. Choose Interactive only for trusted pages.",
          )}
        </p>
      )}
      <SourcePicker
        key={tick}
        entryKey={entry?.key}
        setEntry={setEntry}
        assets={assets}
        setAssets={setAssets}
        mode={mode}
        origins={origins}
        setOrigins={setOrigins}
      />
      {mode !== "document" && (
        <div className="pub-line">
          <input
            type="password"
            disabled={clear}
            autoComplete="new-password"
            placeholder={tr("新提取码，留空不改", "New code, blank to keep")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          {current?.requiresPassword && (
            <label>
              <input
                type="checkbox"
                checked={clear}
                onChange={(e) => {
                  setClear(e.target.checked);
                  setCode("");
                }}
              />
              {tr("取消提取码", "Clear code")}
            </label>
          )}
          <select
            value={days}
            aria-label={tr("有效期", "Expiration")}
            onChange={(e) => setDays(e.target.value)}
          >
            <option value="">
              {current ? tr("保留有效期", "Keep expiry") : tr("长期有效", "No expiry")}
            </option>
            {[1, 7, 30].map((d) => (
              <option value={d} key={d}>
                {d} {tr("天", "days")}
              </option>
            ))}
            {current && <option value="never">{tr("长期有效", "No expiry")}</option>}
          </select>
          {current && (
            <button onClick={() => void run(() => change(access))}>
              {tr("仅更新访问设置", "Save access only")}
            </button>
          )}
        </div>
      )}
      <button
        className="publish-action"
        disabled={!entry || assets.length > 199 || (mode === "interactive" && !/\.html?$/i.test(entry.key))}
        onClick={() => void run(publish)}
      >
        {mode === "document"
          ? tr("继续设置普通分享", "Continue sharing")
          : current
            ? tr("发布新版本", "Publish version")
            : tr("创建固定链接", "Create permanent URL")}
      </button>
      <p role="status">{busy ? tr("处理中…", "Working…") : message}</p>
      {detail && (
        <>
          <b>{tr("历史版本 · 回滚保留当前访问设置", "History · rollback keeps current access settings")}</b>
          {detail.versions.map((v) => (
            <div className="pub-line" key={v.version}>
              <span>
                {timestamp(v.created)} · {v.entry} · {v.files} · {v.version.slice(0, 8)}
              </span>
              {v.version === current?.version ? (
                <strong>{tr("当前", "Live")}</strong>
              ) : (
                <button
                  onClick={() => {
                    if (confirm(tr("将固定链接切到这个版本？", "Switch the public URL to this version?")))
                      void run(() => change({ rollbackTo: v.version }));
                  }}
                >
                  {tr("回滚", "Roll back")}
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </fieldset>
  );
}

export function SourcePicker({
  entryKey,
  setEntry,
  mode,
  assets,
  setAssets,
  origins,
  setOrigins,
}: {
  entryKey?: string;
  setEntry?: (entry: FileRef) => void;
  mode: Mode;
  assets: FileRef[];
  setAssets: (assets: FileRef[]) => void;
  origins: string;
  setOrigins: (origins: string) => void;
}) {
  const [query, setQuery] = useState(""),
    [more, setMore] = useState(false),
    [cursor, setCursor] = useState(""),
    [sources, setSources] = useState<FileRef[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setError("");
      try {
        const qs = new URLSearchParams({ q: query, after: cursor });
        if (entryKey) qs.set("folder", folder(entryKey));
        const r = await api<{ items: FileRef[] }>(base + "/sources?" + qs, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) {
          setSources(r.items);
          setMore(r.items.length === 100);
        }
      } catch (e) {
        if (!ctrl.signal.aborted) setError(errorText(e));
      }
    }, 180);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [query, entryKey, cursor]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {(!entryKey || mode === "interactive") && (
        <>
          <input
            type="search"
            placeholder={tr("按路径筛选源文件", "Filter source paths")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor("");
            }}
          />
          <div className="pub-files">
            {sources
              .filter((f) =>
                entryKey ? f.key !== entryKey : mode !== "interactive" || /\.html?$/i.test(f.key),
              )
              .map((f) =>
                entryKey ? (
                  <label key={f.key}>
                    <input
                      type="checkbox"
                      checked={assets.some((a) => a.key === f.key)}
                      onChange={(e) =>
                        setAssets(e.target.checked ? [...assets, f] : assets.filter((a) => a.key !== f.key))
                      }
                    />
                    {f.key} · {sizeLabel(f.size)}
                  </label>
                ) : (
                  <button
                    type="button"
                    key={f.key}
                    onClick={() => {
                      setEntry?.(f);
                      setSources([]);
                      setQuery("");
                      setCursor("");
                      setMore(false);
                    }}
                  >
                    {f.key} · {sizeLabel(f.size)}
                  </button>
                ),
              )}
          </div>
          <div className="pub-line">
            {cursor && (
              <button type="button" onClick={() => setCursor("")}>
                {tr("首页", "First")}
              </button>
            )}
            {more && sources.length > 0 && (
              <button type="button" onClick={() => setCursor(sources[sources.length - 1].key)}>
                {tr("下一页", "Next")}
              </button>
            )}
          </div>
        </>
      )}
      {mode === "interactive" && (
        <>
          <p>
            {tr(
              "仅发布可信代码。访客可读取全部选中资源。当前资源数",
              "Publish trusted code only. All selected resources will be readable. Selected",
            )}{" "}
            {assets.length}/199
          </p>
          {assets.length > 0 && (
            <details>
              <summary>{tr("核对已选资源", "Review selection")}</summary>
              {assets.map((a) => (
                <button type="button" key={a.key} onClick={() => setAssets(assets.filter((x) => x !== a))}>
                  × {a.key}
                </button>
              ))}
            </details>
          )}
          <label>
            {tr(
              "允许的外部 HTTPS 来源，空格分隔。默认仅本项目",
              "External HTTPS origins, space separated. Default: project only",
            )}
            <input
              value={origins}
              onChange={(e) => setOrigins(e.target.value)}
              placeholder="https://cdn.example.org"
            />
          </label>
        </>
      )}
    </>
  );
}
