import { HtmlRelease, ShareModes, useHtmlSharing } from "./HtmlSharing";
import { tr } from "../i18n";
import { TicketButton } from "./Ticket";
import { displayShareUrl } from "@shared";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, Copy, Dices, Link2, LockKeyhole, X } from "lucide-react";
import type { Share, ShareChanges } from "@shared";
import type { Editor, ShareTools } from "../hooks/useShares";
import { api, dateLabel, errorText, readFolder, sizeLabel } from "../lib/storage";
import { GlassTabs } from "./glass/Controls";

function generate() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => alphabet[n % 32]).join("");
}
function localTime(timestamp: number) {
  const date = new Date(timestamp * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function expiryLabel(share: Share) {
  return share.expiresAt === null
    ? tr("永久有效", "No expiry")
    : dateLabel(share.expiresAt) +
        (share.status === "expired" ? tr(" 已过期", " Expired") : tr(" 到期", " Expires"));
}
function ReaderCheck({ share, tools }: { share: Share; tools: ShareTools }) {
  const [state, setState] = useState<"waiting" | "ready" | "failed" | "restricted">("waiting");
  const [message, setMessage] = useState("");
  const url = share.pageUrl!;
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      const opts = {
        method: "HEAD",
        credentials: "omit" as const,
        cache: "no-store" as const,
        redirect: "error" as const,
        signal: controller.signal,
      };
      const [human, machine] = await Promise.all([fetch(url, opts), fetch(url + ".md", opts)]);
      const restricted = share.requiresPassword || !share.allowDownload;
      if (
        !human.ok ||
        !human.headers.get("content-type")?.includes("text/html") ||
        (restricted
          ? machine.status !== 403
          : !machine.ok || !machine.headers.get("content-type")?.includes("text/markdown"))
      )
        throw Error();
      setState(restricted ? "restricted" : "ready");
    };
    check().catch(() => {
      if (!controller.signal.aborted) setState("failed");
    });
    return () => controller.abort();
  }, [share, url]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(tr("已复制", "Copied"));
    } catch (e) {
      tools.notify(errorText(e), true);
    }
  }
  return (
    <section className="reader-links">
      <div className="reader-heading">
        <strong>{tr("阅读短链", "Reading link")}</strong>
        <span role="status" data-state={state}>
          {state === "waiting"
            ? tr("检查中…", "Checking…")
            : state === "ready"
              ? tr("网页与 Markdown 可读", "Web & Markdown ready")
              : state === "restricted"
                ? tr("已验证访问限制", "Access restrictions verified")
                : tr("未通过读取检查", "Read check failed")}
        </span>
      </div>
      <div className="short-address">
        <a href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
        <button
          type="button"
          className="icon-btn"
          aria-label={tr("复制阅读短链", "Copy reading link")}
          onClick={() => void copy(url)}
        >
          <Copy />
        </button>
      </div>
      {share.stableUrl !== url && (
        <button className="stable" onClick={() => void copy(share.stableUrl!)}>
          {tr("复制固定地址", "Copy permanent URL")}
        </button>
      )}
      {share.allowDownload && (
        <>
          <div className="reader-formats">
            {["md", "txt", "json"].map((ext, i) => (
              <button type="button" key={ext} onClick={() => void copy(url + "." + ext)}>
                {["Markdown", "TXT", "JSON"][i]}
              </button>
            ))}
          </div>
          <button type="button" className="secondary for-agent" onClick={() => void tools.copyAgent(share)}>
            <Bot />
            {tr("复制给 Agent", "Copy for Agent")}
          </button>
        </>
      )}
      {message && <small role="status">{message}</small>}
    </section>
  );
}
type Preflight = { characters: number; sections: number; warnings: string[] };
function usePreflight(key: string, enabled: boolean) {
  const [result, setResult] = useState<Preflight>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    api<Preflight>("shares/inspect?key=" + encodeURIComponent(key), { signal: controller.signal })
      .then(setResult)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [key, enabled]);
  return { result, error };
}

export function CopyLinks({ share, tools }: { share: Share; tools: ShareTools }) {
  return (
    <div className="copy-shares">
      <button onClick={() => tools.copy(share)}>
        <Link2 />
        {tr("复制链接", "Copy link")}
      </button>
      {share.status === "active" && <TicketButton url={share.url} />}
      {share.requiresPassword && (
        <button onClick={() => tools.copy(share, true)}>
          <Copy />
          {tr("复制链接与提取码", "Copy link and code")}
        </button>
      )}
    </div>
  );
}

export function ShareDialog({
  target,
  tools,
  leaving,
}: {
  target: Editor;
  tools: ShareTools;
  leaving: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { share } = target;
  const [result, setResult] = useState<Share>();
  const [days, setDays] = useState(target.restore ? 1 : share ? (share.expiresAt === null ? 3 : 4) : 1);
  const [expires, setExpires] = useState(share?.expiresAt ? localTime(share.expiresAt) : "");
  const [protect, setProtect] = useState(!!share?.requiresPassword || !!target.copyOnly);
  const [password, setPassword] = useState("");
  const [download, setDownload] = useState(share?.allowDownload ?? true);
  const [slug, setSlug] = useState(share?.slug ?? "");
  const [guidance, setGuidance] = useState(share?.guidance ?? "");
  const canRead =
    /\.(html?|md|markdown|txt|csv|json|log|xml|ya?ml|pdf|docx)$/i.test(target.name) &&
    !target.key.endsWith("/");
  const html = useHtmlSharing(target);
  const inspect = usePreflight(
    target.key,
    canRead && !target.copyOnly && !html.pending && html.mode === "document",
  );
  const [note, setNote] = useState(share?.note ?? "");
  const [error, setError] = useState("");
  const folder = target.key.endsWith("/");
  const [files, setFiles] = useState<{ key: string; name: string; etag: string; size: number }[]>();
  const [selected, pick] = useState<string[]>([]);
  const [selectionChanged, flagChange] = useState(false);
  useEffect(() => {
    if (!folder || target.copyOnly) return;
    const ctrl = new AbortController();
    Promise.all([
      readFolder("files", target.key, "", ctrl.signal),
      share
        ? api<{ keys: string[] }>("shares/" + share.id + "/members", { signal: ctrl.signal })
        : Promise.resolve({ keys: [] as string[] }),
    ])
      .then(([rows, existing]) => {
        if (ctrl.signal.aborted) return;
        pick(existing.keys);
        setFiles(
          rows.flatMap((row) =>
            row.is_folder || !row.etag
              ? []
              : [{ key: row.key, name: row.name, etag: row.etag, size: row.size }],
          ),
        );
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(errorText(e));
      });
    return () => ctrl.abort();
  }, [target.key, target.copyOnly, folder, share]);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) tools.setEditing(undefined);
  };
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const title = target.copyOnly
    ? tr("复制链接与提取码", "Copy link and code")
    : html.html && !result
      ? tr("分享网页", "Share HTML")
      : result
        ? share
          ? tr("分享已更新", "Share updated")
          : tr("分享已创建", "Share created")
        : share
          ? tr("编辑分享", "Edit share")
          : tr("创建分享", "Create share");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (target.copyOnly && share) {
        if (await tools.copy(share, true, password)) tools.setEditing(undefined);
        return;
      }
      const changes: ShareChanges = { allowDownload: download, note };
      if (canRead) {
        if (slug.trim() !== (share?.slug ?? "")) changes.slug = slug.trim() || null;
        if (guidance !== (share?.guidance ?? "")) changes.guidance = guidance;
      }
      if (folder && (!share || selectionChanged)) {
        changes.members = files
          ?.filter((f) => selected.includes(f.key))
          .map(({ key, etag }) => ({ key, etag }));
        if (!changes.members?.length)
          throw new Error(tr("请选择至少一个文件。", "Select at least one file."));
      }
      if (days < 3) changes.expiresInDays = ([1, 7, 30] as const)[days];
      else if (days === 3) changes.expiresAt = null;
      else {
        const end = Math.floor(new Date(expires).getTime() / 1000);
        if (!share?.expiresAt || localTime(share.expiresAt) !== expires || target.restore) {
          if (!Number.isFinite(end) || end <= Date.now() / 1000)
            throw new Error(tr("请选择未来的到期时间。", "Choose a future expiry date."));
          changes.expiresAt = end;
        }
      }
      if (!protect) changes.password = null;
      else if (password) changes.password = password;
      else if (!share?.requiresPassword)
        throw new Error(tr("请输入或生成提取码。", "Enter or generate a passcode."));
      if (target.restore) changes.status = "active";
      setResult(await tools.save(target, changes));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="share-dialog glass-sheet"
      data-leaving={leaving}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="icon-btn"
          aria-label={tr("关闭分享", "Close sharing")}
          disabled={busy}
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div className="share-file">
        <Link2 />
        <strong>{target.name}</strong>
      </div>
      {html.html && !html.complete && !result && <ShareModes state={html} busy={busy} />}
      {html.pending ? null : html.mode !== "document" && html.data ? (
        <HtmlRelease
          finish={html.finish}
          key={html.mode}
          target={target}
          mode={html.mode}
          data={html.data}
          tools={tools}
          busy={busy}
          setBusy={setBusy}
          close={close}
        />
      ) : result ? (
        <div className="share-result">
          <small>
            {expiryLabel(result)} ·{" "}
            {result.allowDownload ? tr("允许下载", "Downloads allowed") : tr("仅预览", "Preview only")}
          </small>
          <a href={result.url} target="_blank" rel="noreferrer">
            {displayShareUrl(result.url)}
          </a>
          {result.requiresPassword && password && (
            <p>
              {tr("提取码", "Passcode")} <b className="mono">{password}</b>
            </p>
          )}
          {result.pageUrl && result.status === "active" && <ReaderCheck share={result} tools={tools} />}
          <CopyLinks share={result} tools={tools} />
          <button className="primary" onClick={close}>
            <Check />
            {tr("完成", "Done")}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {!target.copyOnly && (
            <>
              {html.html && share?.status === "active" && <CopyLinks share={share} tools={tools} />}
              {folder && (
                <section className="member-picker">
                  <h3>{tr("选择要分享的文件 · ", "Choose files · ") + selected.length + "/40"}</h3>
                  <small>
                    {tr(
                      "仅包含本次勾选的文件。新增、覆盖或单独移入的文件不会自动共享。此链接的权限独立于单文件分享。",
                      "Only checked files are shared. New, moved-in or replaced files stay private. These permissions are separate from individual shares.",
                    )}
                  </small>
                  {
                    <div>
                      {files?.map((file) => (
                        <label key={file.key}>
                          <input
                            type="checkbox"
                            checked={selected.includes(file.key)}
                            disabled={busy || (selected.length >= 40 && !selected.includes(file.key))}
                            onChange={(e) => {
                              flagChange(true);
                              pick(
                                e.target.checked
                                  ? [...selected, file.key]
                                  : selected.filter((k) => k !== file.key),
                              );
                            }}
                          />
                          <span>{file.name}</span>
                          <small>{sizeLabel(file.size)}</small>
                        </label>
                      ))}
                      {!files?.length && (
                        <p>
                          {files
                            ? tr(
                                "当前目录没有可分享的文件，请进入子目录选择。",
                                "No files here. Open a subfolder to select files.",
                              )
                            : tr("正在读取目录…", "Loading folder…")}
                        </p>
                      )}
                    </div>
                  }
                </section>
              )}
              <h3>{tr("有效期", "Expires")}</h3>
              <GlassTabs
                embedded
                label={tr("有效期", "Expires")}
                choices={[
                  tr("1 天", "1 day"),
                  tr("7 天", "7 days"),
                  tr("30 天", "30 days"),
                  tr("永久", "Never"),
                  tr("自定义", "Custom"),
                ].map((label) => ({ label }))}
                index={days}
                onChange={setDays}
              />
              {days === 4 && (
                <input
                  aria-label={tr("到期时间", "Expiry date")}
                  type="datetime-local"
                  required
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                />
              )}
              <label className="switch-line">
                {tr("访问密码", "Require passcode")}
                <input
                  type="checkbox"
                  role="switch"
                  checked={protect}
                  onChange={(e) => setProtect(e.target.checked)}
                />
              </label>
            </>
          )}
          {protect && (
            <>
              <div className="code-field">
                <LockKeyhole />
                <input
                  autoComplete="off"
                  aria-label={tr("提取码", "Passcode")}
                  maxLength={128}
                  required={target.copyOnly || !share?.requiresPassword}
                  placeholder={
                    target.copyOnly
                      ? tr("请输入原提取码", "Enter the original code")
                      : share?.requiresPassword
                        ? tr("留空保留原提取码", "Leave blank to keep the current code")
                        : tr("输入提取码", "Enter passcode")
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                {!target.copyOnly && (
                  <button type="button" onClick={() => setPassword(generate())}>
                    <Dices />
                    {tr("生成", "Generate")}
                  </button>
                )}
              </div>
              <small>
                {target.copyOnly
                  ? tr(
                      "提取码未保存在浏览器中，验证后将一起复制。",
                      "The code is not stored in this browser. Verify it to copy both.",
                    )
                  : tr(
                      "请单独保存提取码，刷新后无法取回原文。",
                      "Save the code separately. It cannot be recovered after refreshing.",
                    )}
              </small>
            </>
          )}
          {!target.copyOnly && (
            <>
              <label className="switch-line">
                {tr("允许下载", "Downloads allowed")}
                <input
                  type="checkbox"
                  role="switch"
                  checked={download}
                  onChange={(e) => setDownload(e.target.checked)}
                />
              </label>
              {!download && (
                <small>
                  {tr(
                    "仅关闭附件下载。可预览的内容仍可能被访客保存。",
                    "Visitors may still save content they can preview.",
                  )}
                </small>
              )}
              {canRead && (
                <section className="reading-controls">
                  <strong>{tr("阅读与 Agent", "Reader & agents")}</strong>
                  <small role="status">
                    {inspect.error
                      ? tr(
                          "正文提取不可用，仍可分享原文件。",
                          "Text unavailable. Original file sharing is still available.",
                        )
                      : !inspect.result
                        ? tr("正在检查正文…", "Checking content…")
                        : inspect.result.characters
                          ? tr("正文已提取 · ", "Extracted · ") +
                            inspect.result.characters +
                            tr(" 字符 · ", " characters · ") +
                            inspect.result.sections +
                            tr(" 个标题", " headings")
                          : tr("未提取到文字，请检查内容。", "No text extracted. Check your document.")}
                  </small>
                  {!!inspect.result?.warnings.some((w) => w !== "no-text") && (
                    <small>
                      {tr(
                        "检测到脚本或外部资源。阅读页只显示静态内容。",
                        "Scripts or external resources detected. The reader displays static content only.",
                      )}
                    </small>
                  )}
                  <details open={!!share?.slug || !!share?.guidance}>
                    <summary>{tr("自定义短链与 Agent 附言", "Customize URL and agent note")}</summary>
                    <label className="share-note">
                      {tr("自定义短链 · 留空自动生成", "Custom link · optional")}
                      <span className="alias-input">
                        <span>/p/</span>
                        <input
                          aria-label={tr("短链名称", "Short name")}
                          value={slug}
                          placeholder="ai-course"
                          maxLength={60}
                          pattern="[a-z0-9][a-z0-9_\x2d]{2,59}"
                          onChange={(e) => setSlug(e.target.value.toLowerCase())}
                        />
                      </span>
                    </label>
                    <small>
                      {tr(
                        "3–60 位小写字母、数字、短横线或下划线，以字母或数字开头。",
                        "3–60 lowercase letters, digits, hyphens or underscores. Start with a letter or digit.",
                      )}
                    </small>
                    <label className="share-note">
                      {tr("给 Agent 的附言", "Note for agents")}
                      <textarea
                        value={guidance}
                        onChange={(e) => setGuidance(e.target.value)}
                        maxLength={1200}
                        rows={3}
                        placeholder={tr(
                          "随「复制给 Agent」发送，请勿填写密码。",
                          "Included in Copy for Agent. Never enter secrets.",
                        )}
                      />
                    </label>
                  </details>
                </section>
              )}
              <label className="share-note">
                {tr("备注", "Note")}
                <input
                  placeholder={tr("仅管理员可见", "Visible only to you")}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            className="primary"
            disabled={busy || (folder && (!share || selectionChanged) && !selected.length)}
          >
            {busy
              ? tr("正在处理…", "Working…")
              : target.copyOnly
                ? tr("验证并复制", "Verify and copy")
                : target.restore
                  ? tr("保存并恢复", "Save and restore")
                  : share
                    ? tr("保存修改", "Save changes")
                    : tr("创建分享链接", "Create share link")}
          </button>
        </form>
      )}
    </dialog>
  );
}
