import { useEffect, useState } from "react";
import { Check, Copy, FileText, Download, Globe, LockKeyhole } from "lucide-react";
import { tr } from "../i18n";
import type { Editor, ShareTools } from "../hooks/useShares";
import { api, copyLinks, dateLabel, errorText, post } from "../lib/storage";
import { base, SourcePicker, type Project, type Detail, type Mode, type FileRef } from "./Publications";
import { GlassTabs } from "./glass/Controls";

type Inspection = { enabled: boolean; interactive: boolean; entryEtag: string; items: Project[] };
const modes = ["document", "interactive", "download"] as const;
function label(mode: Mode) {
  return mode === "interactive"
    ? tr("交互网页", "Interactive")
    : mode === "download"
      ? tr("直接下载", "Download")
      : tr("静态阅读", "Reader");
}

export function useHtmlSharing(target: Editor) {
  const html = !target.copyOnly && /\.html?$/i.test(target.key);
  const [data, setData] = useState<Inspection>();
  const [failed, fail] = useState(false);
  const [choice, choose] = useState<Mode>();
  const [complete, finish] = useState(false);
  useEffect(() => {
    if (!html) return;
    const ctrl = new AbortController();
    api<Inspection>(base + "/inspect?key=" + encodeURIComponent(target.key), { signal: ctrl.signal })
      .then((result) => {
        if (!ctrl.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [target.key, html]);
  const pending = html && !data && !failed;
  const active = data?.items.filter((p) => p.status === "active");
  // A deliberate edit of a reading link always starts on that link.
  const initial =
    !target.fromFile || !data?.enabled
      ? "document"
      : active?.some((p) => p.renderMode === "interactive") || (data.interactive && !active?.length)
        ? "interactive"
        : (active?.[0]?.renderMode ?? "document");
  return { html, pending, data, complete, finish, failed, mode: choice ?? initial, choose };
}

export function ShareModes({ state, busy }: { state: ReturnType<typeof useHtmlSharing>; busy: boolean }) {
  const { data, mode, choose, failed, pending } = state;
  return (
    <section className="html-modes">
      <div role="group" aria-label={tr("分享方式", "Share mode")}>
        {modes.map((m, i) => {
          const Icon = [FileText, Globe, Download][i];
          return (
            <button
              type="button"
              key={m}
              aria-pressed={mode === m}
              disabled={busy || (m !== "document" && !data?.enabled)}
              onClick={() => choose(m)}
            >
              <Icon />
              {label(m)}
            </button>
          );
        })}
      </div>
      <small role="status">
        {pending ? (
          tr("正在检查网页…", "Checking page…")
        ) : failed ? (
          tr(
            "网页检查失败。可先使用静态阅读，重新打开分享可重试。",
            "Page check failed. Reopen to retry or use Reader.",
          )
        ) : !data?.enabled ? (
          tr(
            "静态阅读会过滤脚本。配置独立发布域名后即可使用另两种方式。",
            "Reader strips scripts. Configure a separate publishing domain to enable other modes.",
          )
        ) : mode === "download" ? (
          tr("访客直接下载 HTML 原文件。", "Visitors download the original HTML file.")
        ) : mode === "interactive" ? (
          <>
            {data.interactive && <strong>{tr("推荐交互网页 · ", "Interactive recommended · ")}</strong>}
            {tr(
              "此链接会在独立域名运行脚本。只发布你信任的网页。",
              "Scripts run on a separate domain. Only publish trusted pages.",
            )}
          </>
        ) : data.interactive ? (
          tr(
            "检测到交互内容。静态阅读不运行脚本，动画、游戏或 3D 场景请选择「交互网页」。",
            "Reader blocks scripts. Choose Interactive for animations, games or 3D.",
          )
        ) : (
          tr("适合文章和报告。阅读页会过滤脚本。", "For articles and reports. Scripts are disabled.")
        )}
      </small>
    </section>
  );
}

type Props = {
  target: Editor;
  tools: ShareTools;
  mode: Mode;
  data: Inspection;
  busy: boolean;
  finish: (done: boolean) => void;
  setBusy: (busy: boolean) => void;
  close: () => void;
};

function LiveLink({
  project,
  code,
  copied = false,
  onRevoke,
}: {
  project: Project;
  code?: string;
  copied?: boolean;
  onRevoke?: () => void;
}) {
  const [message, setMessage] = useState("");
  async function copy(both: boolean) {
    try {
      await copyLinks(both ? [project.url, tr("提取码：", "Passcode: ") + code] : [project.url]);
      setMessage(
        both ? tr("已复制链接与提取码", "Link and passcode copied") : tr("链接已复制", "Link copied"),
      );
    } catch {
      setMessage(tr("请长按或选中上方地址手动复制。", "Select the address above to copy it manually."));
    }
  }
  return (
    <section className="share-result live-link">
      <strong>
        {label(project.renderMode)} ·{" "}
        {project.requiresPassword ? tr("需提取码", "Protected") : tr("免密", "Public")}
      </strong>
      <small>
        {project.expiresAt
          ? dateLabel(project.expiresAt) + tr(" 到期", " expiry")
          : tr("永久有效", "No expiry")}
      </small>
      <a href={project.url} target="_blank" rel="noreferrer">
        {project.url}
      </a>
      {code && (
        <span>
          {tr("提取码 ", "Passcode ")}
          <b className="mono">{code}</b>
        </span>
      )}
      <div className="copy-shares">
        <button type="button" onClick={() => void copy(false)}>
          <Copy />
          {tr("复制链接", "Copy link")}
        </button>
        {code && (
          <button type="button" onClick={() => void copy(true)}>
            {tr("复制链接与提取码", "Copy link and code")}
          </button>
        )}
        {onRevoke && (
          <button type="button" onClick={onRevoke}>
            {tr("撤销链接", "Revoke link")}
          </button>
        )}
      </div>
      {(message || copied) && <small role="status">{message || tr("链接已复制", "Link copied")}</small>}
    </section>
  );
}

export function HtmlRelease(props: Props) {
  const { data, mode, busy } = props;
  const [result, showResult] = useState<{ share: Project; code: string; copied: boolean }>();
  const items = data.items.filter((p) => p.renderMode === mode);
  // The uploader preserves both copies by appending " (2)", " (3)", etc.
  // Offer the existing address explicitly. Never select a different source on its own.
  const original = (key: string) => key.replace(/ \(\d+\)(?=\.html?$)/i, "");
  const alternatives = props.tools.releases.filter(
    (p) =>
      p.renderMode === mode &&
      p.key !== props.target.key &&
      original(p.key) === original(props.target.key) &&
      !items.some((item) => item.id === p.id),
  );
  const candidates = [...items, ...alternatives];
  const [selected, select] = useState(items.find((p) => p.status === "active")?.id ?? items[0]?.id ?? "");
  const project = candidates.find((p) => p.id === selected);
  if (result)
    return (
      <div className="share-result">
        <strong>
          {selected ? tr("已更新，原地址不变", "Updated at the same URL") : tr("分享已创建", "Link created")}
        </strong>
        <LiveLink project={result.share} code={result.code} copied={result.copied} />
        {!result.copied && (
          <small>
            {tr("未能自动复制，请点击「复制链接」。", "Automatic copy unavailable. Use Copy link.")}
          </small>
        )}
        <button className="primary" onClick={props.close}>
          <Check />
          {tr("完成", "Done")}
        </button>
      </div>
    );
  return (
    <>
      {candidates.length > 0 && (
        <select
          className="release-select"
          disabled={busy}
          aria-label={tr("选择链接", "Select link")}
          value={selected}
          onChange={(e) => select(e.target.value)}
        >
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.key !== props.target.key && tr("沿用 ", "Reuse ") + p.key.split("/").pop() + " · "}
              {p.status === "active"
                ? tr("已有链接", "Current link")
                : p.status === "revoked"
                  ? tr("已撤销", "Revoked")
                  : tr("已过期", "Expired")}
              {" · "}
              {p.id.slice(-6)}
              {p.requiresPassword ? tr(" · 已加密", " · Protected") : ""}
            </option>
          ))}
          <option value="">{tr("另建独立链接", "Create a separate link")}</option>
        </select>
      )}
      {alternatives.length > 0 && !selected && (
        <small className="other-link">
          {tr(
            "检测到同名网页，可从上方选择沿用旧链接。",
            "A similar file is published. Choose its link above to reuse it.",
          )}
        </small>
      )}
      {selected && !project ? (
        <p role="alert">{tr("原链接已变更，请重新打开分享。", "Link changed. Reopen sharing.")}</p>
      ) : (
        <ReleaseForm key={selected} {...props} project={project} showResult={showResult} />
      )}
    </>
  );
}

function ReleaseForm({
  data,
  target,
  mode,
  project,
  busy,
  tools,
  setBusy,
  finish,
  close,
  showResult,
}: Props & {
  project?: Project;
  showResult: (result: { share: Project; code: string; copied: boolean }) => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState("");
  const [assets, setAssets] = useState<FileRef[]>([]);
  const [origins, setOrigins] = useState("");
  const [settings, showSettings] = useState(!project || project.status !== "active");
  const [expanded, expand] = useState(false);
  const [dirty, change] = useState(false);
  const active = project?.status === "active";
  const [days, setDays] = useState(active ? 4 : 1);
  const [protect, setProtect] = useState(
    project?.requiresPassword ??
      (!!target.share?.requiresPassword || data.items.some((p) => p.requiresPassword)),
  );
  const [code, setCode] = useState("");
  useEffect(() => {
    if (!project) return;
    const ctrl = new AbortController();
    api<Detail>(base + "?id=" + project.id, { signal: ctrl.signal })
      .then((d) => {
        if (ctrl.signal.aborted) return;
        if (d.share.revision !== project.revision || d.share.key !== project.key)
          throw Error(tr("链接已更新，请重新打开分享。", "Link changed. Reopen sharing."));
        const version = d.versions.find((v) => v.version === d.share.version)!;
        setOrigins(JSON.parse(version.origins).join(" "));
        setAssets(d.files.slice(1).map((f) => d.latest.find((x) => x.key === f.key) ?? f));
        setDetail(d);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(errorText(e));
      });
    return () => ctrl.abort();
  }, [project?.id, project?.revision, project?.key]);
  const changed =
    detail &&
    (detail.share.key !== target.key ||
      detail.files[0].etag !== data.entryEtag ||
      detail.files.slice(1).some((f) => !detail.latest.some((a) => a.key === f.key && a.etag === f.etag)));
  const update = !project || changed || dirty;
  const missing = detail && assets.some((f) => !detail.latest.some((a) => a.key === f.key));
  const [reviewed, review] = useState(false);
  const changedAssets =
    detail && assets.filter((f) => detail.files.some((old) => old.key === f.key && old.etag !== f.etag));
  async function revoke() {
    if (
      !project ||
      busy ||
      !window.confirm(
        tr(
          "撤销此链接？源文件和其他链接会保留。",
          "Revoke this link? Your file and other links will remain.",
        ),
      )
    )
      return;
    setBusy(true);
    try {
      await api(base + "/" + project.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expectedRevision: project.revision }),
      });
      tools.refresh();
      tools.notify(tr("链接已撤销", "Link revoked"));
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    setBusy(true);
    setError("");
    try {
      const access = {
        ...(days === 4 ? {} : days === 3 ? { expiresAt: null } : { expiresInDays: [1, 7, 30][days] }),
        ...(protect ? (code ? { password: code } : {}) : { password: null }),
        expectedRevision: project?.revision,
      };
      const request = update
        ? post<{ share: Project }>(base, {
            key: target.key,
            entryEtag: data.entryEtag,
            projectId: project?.id,
            renderMode: mode,
            ...access,
            ...(project && !active ? { restore: true } : {}),
            ...(mode === "interactive"
              ? {
                  assets: assets.map(({ key, etag }) => ({ key, etag })),
                  externalOrigins: origins.trim() ? origins.trim().split(/\s+/) : [],
                }
              : {}),
          })
        : api<{ share: Project }>(base + "/" + project!.id, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...access, ...(!active ? { status: "active" } : {}) }),
          });
      // Start clipboard access within the click gesture. Never retry publication on clipboard failure.
      const outcome = request.then(({ share }) => {
        if (share.status !== "active")
          throw Error(tr("链接已失效，请重新打开分享。", "Link inactive. Reopen sharing."));
        return share;
      });
      const copy = copyLinks([outcome.then((p) => p.url)]).then(
        () => true,
        () => false,
      );
      const result = await outcome;
      showResult({ share: result, code: protect ? code : "", copied: await copy });
      finish(true);
      tools.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const action =
    project && !active
      ? tr("恢复原链接并复制", "Restore and copy")
      : project
        ? update
          ? tr("更新原链接并复制", "Update and copy")
          : tr("保存设置并复制", "Save and copy")
        : mode === "interactive"
          ? tr("发布交互网页并复制", "Publish interactive page and copy")
          : tr("生成下载链接并复制", "Create download link and copy");
  return (
    <>
      {project && active && <LiveLink project={project} onRevoke={() => void revoke()} />}
      {error && <p role="alert">{error}</p>}
      {project && !detail ? (
        !error && <p role="status">{tr("检查版本…", "Checking version…")}</p>
      ) : (
        <form
          inert={busy}
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void publish();
          }}
        >
          {changed && (
            <strong>
              {tr(
                "源文件已变更。更新后，访客用原链接即可看到新版本。",
                "Source changed. Update to serve the new version at the same URL.",
              )}
            </strong>
          )}
          {project && !active && (
            <small>
              {tr(
                "恢复后，持有原链接的人将重新获得访问权限。",
                "Restoring grants access to previous link holders.",
              )}
            </small>
          )}
          {active && (
            <button
              className="release-options"
              type="button"
              aria-expanded={settings}
              onClick={() => showSettings(!settings)}
            >
              {settings
                ? tr("收起设置", "Hide settings")
                : mode === "interactive"
                  ? tr("有效期、密码与资源设置", "Expiry, passcode & assets")
                  : tr("有效期和密码设置", "Expiry & passcode")}
            </button>
          )}
          {settings && (
            <>
              <h3>{tr("有效期", "Expires")}</h3>
              <GlassTabs
                embedded
                label={tr("有效期", "Expires")}
                index={days}
                onChange={setDays}
                choices={[
                  tr("1 天", "1 day"),
                  tr("7 天", "7 days"),
                  tr("30 天", "30 days"),
                  tr("永久", "Never"),
                  ...(active ? [tr("保留", "Keep")] : []),
                ].map((label) => ({ label }))}
              />
              <label className="switch-line">
                {tr("访问密码", "Require passcode")}
                <input
                  type="checkbox"
                  role="switch"
                  checked={protect}
                  onChange={(e) => {
                    setProtect(e.target.checked);
                    setCode("");
                  }}
                />
              </label>
              {protect && (
                <div className="code-field">
                  <LockKeyhole />
                  <input
                    required={!project?.requiresPassword}
                    maxLength={128}
                    autoComplete="off"
                    aria-label={tr("提取码", "Passcode")}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={
                      project?.requiresPassword
                        ? tr("留空保留原提取码", "Leave blank to keep the code")
                        : tr("输入提取码", "Enter passcode")
                    }
                  />
                </div>
              )}
              {mode === "interactive" && (
                <details className="releases link-assets" onToggle={(e) => expand(e.currentTarget.open)}>
                  <summary>
                    {tr("附带资源与外部来源", "Assets & external origins")}
                    {assets.length ? " · " + assets.length : ""}
                  </summary>
                  {expanded && (
                    <SourcePicker
                      entryKey={target.key}
                      mode={mode}
                      assets={assets}
                      origins={origins}
                      setAssets={(value) => {
                        setAssets(value);
                        change(true);
                        review(false);
                      }}
                      setOrigins={(value) => {
                        setOrigins(value);
                        change(true);
                      }}
                    />
                  )}
                </details>
              )}
            </>
          )}
          {missing && (
            <small role="alert">
              {tr(
                "部分资源已移除，请在附带资源中取消选择或重新上传。",
                "Deselect or replace missing assets before updating.",
              )}
            </small>
          )}
          {!!changedAssets?.length && (
            <label className="asset-review">
              <input type="checkbox" required checked={reviewed} onChange={(e) => review(e.target.checked)} />
              {tr("一并发布已变更的资源 ", "Include updated assets ")}
              {changedAssets.map((f) => f.key).join(", ")}
            </label>
          )}
          {(settings || update) && (
            <button
              className="primary"
              disabled={
                busy || missing || assets.length > 199 || (protect && !project?.requiresPassword && !code)
              }
            >
              {busy ? tr("正在处理…", "Working…") : action}
            </button>
          )}
        </form>
      )}
    </>
  );
}
