import { uiLabel, tr } from "../i18n";
import { SlideConfirm } from "./SlideConfirm";
import { useEffect, useRef, useState } from "react";
import { LockKeyhole, X } from "lucide-react";
import { splitName, renameTo } from "../lib/filename";
import { errorText, post, type Item } from "../lib/storage";
import { urlSources, type Source } from "../lib/upload";

export type Operation = {
  type: "新建文件夹" | "从 URL 拉取" | "重命名" | "移动" | "删除" | "编辑标签";
  item?: Item;
};
type Props = {
  operation: Operation;
  mediaPrefix?: string;
  leaving: boolean;
  prefix: string;
  close: () => void;
  done: (text: string) => void;
  importFile: (sources: Source[]) => void;
};
export function Operations({ operation, prefix, close, done, importFile, leaving, mediaPrefix }: Props) {
  const nameInput = useRef<HTMLInputElement>(null);
  const [unlocked, setUnlocked] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { type, item } = operation;
  const { stem, extension } = splitName(item?.name ?? "", !!item?.is_folder);
  const [suffix, setSuffix] = useState(extension.slice(1));
  const [draft, setDraft] = useState(stem);
  const [server, setServer] = useState(false);
  const [error, setError] = useState("");
  const [target, setTarget] = useState(item?.parent_prefix ?? "");
  const publish =
    type === "移动" &&
    item?.category === "files" &&
    !!mediaPrefix &&
    (target.trim() + "/").startsWith(mediaPrefix);
  const [allowPublish, consent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    nameInput.current?.select();
    return () => el.close();
  }, []);
  async function submit(value: string, confirmed = false) {
    if (busy || (type === "删除" && !confirmed)) return;
    setBusy(true);
    setError("");
    try {
      if (type === "从 URL 拉取") {
        importFile(urlSources(value, server));
        close();
        return;
      }
      if (type === "新建文件夹") {
        if (value.includes("/") || !value)
          throw new Error(tr("请输入不含斜线的文件夹名", "Enter a folder name without slashes"));
        await post("objects/folder", { key: prefix + value + "/" });
      }
      if (type === "重命名" && item) {
        const name = renameTo(item.name, !!item.is_folder, value, unlocked ? suffix : undefined);
        if (name === item.name) {
          close();
          return;
        }
        await post("objects/rename", { key: item.key, name });
      }
      if (type === "移动")
        await post("objects/move", {
          key: item!.key,
          publish: !!publish && allowPublish,
          target_folder: value.endsWith("/") ? value : value + "/",
        });
      if (type === "编辑标签" && item) {
        const tags = value
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean);
        await post("objects/tags", { keys: [item.key], mode: "replace", tags });
      }
      if (type === "删除") await post("trash", { keys: [item!.key], confirm: true });
      done(type === "删除" ? tr("已移至回收站", "Moved to trash") : uiLabel(type) + tr("成功", " complete"));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  const label =
    type === "移动"
      ? tr("目标目录（含分区前缀）", "Destination folder including storage prefix")
      : tr("名称", "Name");
  return (
    <dialog
      className="operation glass-sheet"
      data-leaving={leaving}
      inert={leaving}
      ref={dialog}
      aria-label={uiLabel(type)}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{uiLabel(type)}</h2>
        <button className="icon-btn" aria-label={tr("取消", "Cancel")} disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      {type === "删除" ? (
        <>
          <p>
            {tr("将「", "Move “")}
            {item?.name}
            {tr("」", "”")}
            {item?.is_folder ? tr("及其全部内容", " and its contents") : ""}
            {tr(
              "移至回收站？相关分享会失效，文件仍占用存储空间。",
              " to trash? Links will stop working. Storage is still used.",
            )}
          </p>
          <SlideConfirm
            label={tr("滑动以移至回收站", "Slide to move to trash")}
            disabled={busy}
            confirm={() => void submit("", true)}
          />
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(String(new FormData(e.currentTarget).get("value")).trim());
          }}
        >
          {type === "编辑标签" ? (
            <label>
              {tr(
                "用逗号分隔标签，留空可移除全部标签",
                "Separate tags with commas. Leave blank to clear all.",
              )}
              <input autoFocus name="value" defaultValue={item?.tags?.join(", ")} />
            </label>
          ) : type === "从 URL 拉取" ? (
            <>
              <label>
                {tr("文件网址 · 每行一条，最多 20 条", "File URLs · up to 20, one per line")}
                <textarea
                  required
                  autoFocus
                  name="value"
                  rows={4}
                  spellCheck={false}
                  placeholder="https://cdn.example.org/image.png"
                />
              </label>
              <label className="import-mode">
                <input type="checkbox" checked={server} onChange={(e) => setServer(e.target.checked)} />
                {tr("通过工作台拉取", "Fetch through the workspace")}
              </label>
              <small>
                {server
                  ? tr(
                      "仅限实例设置中的可信 HTTPS 来源，每个文件最多 20 MiB。",
                      "Only trusted HTTPS hosts in Settings. Up to 20 MiB per file.",
                    )
                  : tr(
                      "由浏览器读取，来源需允许跨域访问。任务将逐项加入上传队列。",
                      "Your browser will fetch each URL. The source must allow cross-origin requests.",
                    )}
              </small>
            </>
          ) : type === "重命名" && item ? (
            <>
              <label htmlFor="rename-stem">
                {item.is_folder ? tr("文件夹名称", "Folder name") : tr("文件名", "File name")}
              </label>
              <div className="name-editor">
                <input
                  id="rename-stem"
                  autoFocus
                  required
                  ref={nameInput}
                  name="value"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                {extension &&
                  (unlocked ? (
                    <input
                      aria-label={tr("新扩展名", "New extension")}
                      className="suffix-field"
                      value={suffix}
                      onChange={(e) => setSuffix(e.target.value)}
                      placeholder={tr("扩展名", "Extension")}
                    />
                  ) : (
                    <span title={tr("扩展名已锁定", "Extension locked")}>
                      <LockKeyhole />
                      {extension}
                    </span>
                  ))}
              </div>
              {extension && (
                <label className="unlock">
                  <input type="checkbox" checked={unlocked} onChange={(e) => setUnlocked(e.target.checked)} />
                  {tr("修改扩展名", "Edit extension")}
                </label>
              )}
              {unlocked ? (
                <small>
                  {tr(
                    "更改或移除扩展名可能导致文件无法打开。留空将移除后缀。",
                    "Changing or removing the extension may prevent the file from opening. Leave empty to remove it.",
                  )}
                </small>
              ) : (
                extension && (
                  <small>
                    {tr("自动保留", "Keeping the")} {extension} {tr("后缀。", "extension.")}
                  </small>
                )
              )}
            </>
          ) : (
            <label>
              {label}
              <input
                required
                autoFocus
                name="value"
                type="text"
                defaultValue={type === "移动" ? item?.parent_prefix : ""}
                onChange={(e) => {
                  if (type === "移动") {
                    setTarget(e.target.value);
                    consent(false);
                  }
                }}
              />
            </label>
          )}

          {publish && (
            <label className="unlock">
              <input type="checkbox" checked={allowPublish} onChange={(e) => consent(e.target.checked)} />
              {tr(
                "我确认移入图床，原分享将失效，文件可通过直链公开访问。",
                "I understand that moving to Media disables old links and makes files public.",
              )}
            </label>
          )}
          <button className="primary" disabled={busy || (!!publish && !allowPublish)}>
            {busy ? tr("处理中…", "Working…") : uiLabel(type)}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
