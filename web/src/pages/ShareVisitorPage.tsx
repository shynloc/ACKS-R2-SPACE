import { applyBrand, LanguageSwitch } from "../components/Identity";
import { apiHint, tr } from "../i18n";
import { APP_DISPLAY_NAME } from "@shared";
import { TicketButton } from "../components/Ticket";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Folder, Download, FileText, Layers, LockKeyhole, Link2Off, Clock3, ArrowRight } from "lucide-react";
import { decodeSharePath, encodeSharePath, type VisitorInfo } from "@shared";
import { dateLabel, sizeLabel } from "../lib/storage";

function TextPreview({ url, size }: { url: string; size: number }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    if (size)
      fetch(url, { signal: controller.signal, headers: { Range: "bytes=0-262143" } })
        .then((r) => {
          if (!r.ok) throw new Error();
          return r.text();
        })
        .then(setText)
        .catch(() => {
          if (!controller.signal.aborted)
            setText(tr("暂时无法预览，请刷新页面。", "Preview unavailable. Refresh to retry."));
        });
    return () => controller.abort();
  }, [url, size]);
  return (
    <>
      <pre>{size ? text : tr("空白文件", "Empty file")}</pre>
      {size > 262144 && <small>{tr("仅展示前 256 KiB。", "Showing the first 256 KiB only.")}</small>}
    </>
  );
}
function Content({ info, url }: { info: VisitorInfo; url: string }) {
  if (info.htmlPreview)
    return (
      <div>
        <a className="secondary" href={url + "?preview=html"} target="_blank" rel="noopener noreferrer">
          {tr("打开独立 HTML 预览 ↗", "Open isolated HTML preview ↗")}
        </a>
        <small>
          {tr(
            "静态预览不运行脚本，不加载外部资源。",
            "Static preview blocks scripts and external resources.",
          )}
        </small>
      </div>
    );
  switch (info.preview) {
    case "image":
      return <img src={url} alt={info.name} />;
    case "video":
      return (
        <video
          src={url}
          controls
          controlsList={info.allowDownload ? undefined : "nodownload"}
          playsInline
          preload="metadata"
        />
      );
    case "audio":
      return (
        <audio
          src={url}
          controls
          controlsList={info.allowDownload ? undefined : "nodownload"}
          preload="metadata"
        />
      );
    case "pdf":
      return <iframe src={info.allowDownload ? url : url + "#toolbar=0"} title={info.name} />;
    case "text":
      return <TextPreview size={info.size} url={url} />;
    default:
      return (
        <p>
          {info.allowDownload
            ? tr("此格式不支持在线预览，请下载后查看。", "Preview unavailable. Download the file to open it.")
            : tr(
                "此文件无法在线预览，分享者未开放下载。",
                "This file has no preview and downloads are disabled.",
              )}
        </p>
      );
  }
}
const messages: Record<string, string> = {
  share_expired: tr("分享已过期", "This share has expired"),
  share_revoked: tr("分享已撤销", "This share was revoked"),
  share_not_found: tr("分享不存在", "Share not found"),
  unavailable: tr("分享暂不可用", "Share temporarily unavailable"),
};
export function ShareVisitorPage() {
  // Read the escaped pathname directly: the router's splat has already been decoded.
  const { pathname, search } = useLocation();
  const relative = decodeSharePath(pathname.slice("/s/".length));
  const path = relative
    ? "/api/public/shares/" + encodeSharePath(relative) + (pathname.endsWith("/") ? "/" : "")
    : "";

  const [info, setInfo] = useState<VisitorInfo>();
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setError("");
    setInfo(undefined);
    if (!path) {
      setError("share_not_found");
      return;
    }
    fetch(path + (path.endsWith("/content") ? "?meta=1" : ""), { signal: c.signal, cache: "no-store" })
      .then(async (r) => {
        const data = await r.json();
        if (c.signal.aborted) return;
        if (!r.ok) setError(data.code || "unavailable");
        else {
          // The share cookie is scoped to /api/public/shares/. Only this endpoint
          // can exchange it for a one-use grant on the isolated host.
          const query = new URLSearchParams(search);
          if (data.unlocked && query.get("info") !== "1") {
            const entry = query.get("entry");
            if (
              data.kind === "folder" &&
              entry &&
              data.members?.some(
                (file: { entry: string; htmlPreview?: boolean }) => file.entry === entry && file.htmlPreview,
              )
            ) {
              location.replace(path + "?entry=" + encodeURIComponent(entry) + "&preview=html");
              return;
            }
            if (data.htmlPreview) {
              location.replace(path + "/content?preview=html");
              return;
            }
          }
          applyBrand(data.brand);
          setInfo(data);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setError("unavailable");
      });
    return () => c.abort();
  }, [path, revision, search]);
  useEffect(() => {
    if (!info?.expiresAt) return;
    const delay = info.expiresAt * 1000 - Date.now();
    if (delay > 2147483647) return;
    const timer = setTimeout(() => setError("share_expired"), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [info]);
  async function verify(password: string) {
    setBusy(true);
    setWarning("");
    try {
      const res = await fetch(
        path.replace(/\/$/, "") + "/verify" + (info?.kind === "folder" ? "?folder=1" : ""),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        },
      );
      const data = await res.json();
      if (res.ok) {
        setVerified(true);
        setRevision((n) => n + 1);
      } else if ([410, 404].includes(res.status)) setError(data.code);
      else
        setWarning(
          data.hint
            ? apiHint(data.code, data.hint)
            : tr("验证失败，请稍后重试。", "Verification failed. Try again later."),
        );
    } catch {
      setWarning(tr("网络连接失败，请重试。", "Network error. Please retry."));
    } finally {
      setBusy(false);
    }
  }
  const content = path + "/content";
  return (
    <main className="visitor">
      <section
        className={"glass-sheet visitor-card" + (!error && info?.unlocked && info.canPreview ? " wide" : "")}
      >
        <header>
          {info?.brand?.siteLogo ? (
            <img className="visitor-logo" src={info.brand.siteLogo} alt="" />
          ) : (
            <span className="brand">
              <Layers />
            </span>
          )}
          <span className="site-name">{info?.brand?.siteName || APP_DISPLAY_NAME}</span>
          <LanguageSwitch />
          {info?.unlocked && !error && <TicketButton url={location.origin + pathname} />}
        </header>
        {error ? (
          <div className="visitor-error" role="alert">
            {error === "share_expired" ? <Clock3 /> : <Link2Off />}
            <h1>{messages[error] || tr("分享暂不可用", "Share temporarily unavailable")}</h1>
            <p>
              {tr(
                "请联系分享者确认链接或获取新的分享。",
                "Ask the owner to check the link or send a new one.",
              )}
            </p>
            {error === "unavailable" && (
              <button className="secondary" onClick={() => setRevision((n) => n + 1)}>
                {tr("重新加载", "Reload")}
              </button>
            )}
          </div>
        ) : !info ? (
          <p role="status">{tr("正在读取分享…", "Loading share…")}</p>
        ) : (
          <>
            <div className="visitor-file solid-content">
              {info.kind === "folder" ? <Folder /> : <FileText />}
              <div>
                <h1>{info.name}</h1>
                <small>
                  {sizeLabel(info.size)} ·{" "}
                  {info.expiresAt
                    ? dateLabel(info.expiresAt) + tr(" 到期", " Expires")
                    : tr("永久有效", "No expiry")}
                </small>
              </div>
            </div>
            {!info.unlocked ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void verify(String(new FormData(e.currentTarget).get("password")));
                }}
              >
                <label htmlFor="pass">
                  <LockKeyhole />
                  {tr("此分享需要提取码", "Passcode required")}
                </label>
                <input
                  id="pass"
                  name="password"
                  autoComplete="off"
                  required
                  maxLength={128}
                  placeholder={tr("输入分享者提供的提取码", "Enter the passcode")}
                />
                {(warning || verified) && (
                  <p role="alert">
                    {warning ||
                      tr("请允许此站点使用 Cookie 后再试。", "Allow cookies for this site and try again.")}
                  </p>
                )}
                <button className="primary" disabled={busy}>
                  {busy ? tr("验证中…", "Verifying…") : tr("解锁文件", "Unlock")}
                  <ArrowRight />
                </button>
              </form>
            ) : (
              <>
                {info.kind === "folder" ? (
                  <div className="visitor-members">
                    <h2>
                      {tr("共享文件 ·", "Shared files ·")} {info.members?.length || 0}
                    </h2>
                    {info.members?.map((file) => {
                      const url = path + "?entry=" + encodeURIComponent(file.entry);
                      return (
                        <article key={file.entry}>
                          <div>
                            <strong>{file.name}</strong>
                            <small>{sizeLabel(file.size)}</small>
                          </div>
                          {(file.htmlPreview || file.canPreview) && (
                            <a
                              target="_blank"
                              rel="noopener noreferrer"
                              href={
                                file.htmlPreview ? pathname + "?entry=" + encodeURIComponent(file.entry) : url
                              }
                            >
                              {tr("预览", "Preview")}
                            </a>
                          )}
                          {info.allowDownload ? (
                            <a href={url + "&download=1"} download={file.name}>
                              {tr("下载", "Download")}
                            </a>
                          ) : (
                            !file.canPreview &&
                            !file.htmlPreview && <small>{tr("未开放下载", "Download disabled")}</small>
                          )}
                        </article>
                      );
                    })}
                    {!info.members?.length && <p>{tr("没有可访问的文件。", "No files available.")}</p>}
                  </div>
                ) : (
                  <>
                    <div className="visitor-preview">
                      <Content info={info} url={content} />
                    </div>
                    {info.allowDownload ? (
                      <a className="primary" download={info.name} href={content + "?download=1"}>
                        <Download />
                        {tr("下载文件", "Download file")}
                      </a>
                    ) : (
                      (info.canPreview || info.htmlPreview) && (
                        <small>
                          {tr("仅供预览 · 分享者未开放下载", "Preview only · downloads disabled")}
                        </small>
                      )
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}
