import { tr } from "../i18n";
import { TicketButton } from "./Ticket";
import { displayShareUrl } from "@shared";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Dices, Link2, LockKeyhole, X } from "lucide-react";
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
      {result ? (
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
