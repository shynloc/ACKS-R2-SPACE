import { uiLabel, tr } from "../i18n";
import { FlowMenu } from "./glass/Controls";
import { SlideConfirm } from "./SlideConfirm";
import { createPortal } from "react-dom";
import { supported } from "../studio/engine";
import { Images, Tags, Share2, Ellipsis, Download, FileCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Folder, FolderInput, Link2, Trash2, X } from "lucide-react";
import { parentPrefix, readableShareUrl, type Category } from "@shared";
import {
  api,
  apiCode,
  sizeLabel,
  errorText,
  copyLinks,
  link,
  post,
  readFolder,
  type Item,
  type Zones,
} from "../lib/storage";
import type { ShareTools } from "../hooks/useShares";

type Mode = "移动" | "删除" | "创建分享" | "打标签";
type Props = {
  editImages: (items: Item[]) => void;
  rows: Item[];
  selected: Item[];
  zones: Zones;
  shares: ShareTools;
  change: (keys?: Set<string>) => void;
  refresh: () => void;
};
export function BatchBar({ editImages, rows, selected, zones, shares, change, refresh }: Props) {
  const [action, setAction] = useState<Mode>();
  const [removeTags, setRemoveTags] = useState(false);
  const [draft, edit] = useState("");
  const files = selected.filter((i) => !i.is_folder);
  const total = files.reduce((sum, i) => sum + i.size, 0);
  const privateFiles = files.filter((i) => i.category === "files");
  const openFolders = selected.some((i) => i.is_folder);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [folder, setFolder] = useState("");
  const [dirs, setDirs] = useState<string[]>();
  const category: Category = folder.startsWith(zones.media) ? "media" : "files";
  const publish = category === "media" && selected.some((i) => i.category === "files");
  const keys = selected.map((i) => i.key);
  const count = keys.length,
    all = count === rows.length;
  const toggleAll = () => change(new Set(all ? [] : rows.map((i) => i.key)));
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        action ||
        document.querySelector("dialog[open],[role=menu]") ||
        e.target instanceof HTMLInputElement
      )
        return;
      if (e.key === "Escape") change();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        change(new Set(rows.map((i) => i.key)));
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [action, rows, change]);
  useEffect(() => {
    if (!action) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [action]);
  useEffect(() => {
    if (action !== "移动") return;
    const controller = new AbortController();
    setDirs(undefined);
    setError("");
    readFolder(category, folder, "", controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setDirs(items.filter((i) => i.is_folder).map((i) => i.key));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [folder, action, category]);
  async function copy(markdown = false) {
    const urls = selected.flatMap<string | Promise<string>>((item) => {
      if (item.is_folder) return [];
      if (item.category === "media") return [link(item, markdown ? "Markdown" : tr("直链", "URL"))];
      const share = shares.byKey.get(item.key);
      if (share?.status !== "active" || shares.error) return [];
      const url = readableShareUrl(share.url);
      return [markdown ? "[" + item.name.replace(/[\\[\]]/g, "\\$&") + "](<" + url + ">)" : url];
    });
    if (!urls.length)
      return shares.notify(
        tr(
          "仅可复制已分享的文档或公开媒体链接",
          "Only shared documents and public media have shareable links.",
        ),
        true,
      );
    try {
      await copyLinks(urls);
      shares.notify(
        tr("已复制 ", "Copied ") +
          urls.length +
          tr(" 条链接", " links") +
          (urls.length < count
            ? tr("，跳过 ", ", skipped ") + (count - urls.length) + tr(" 项", " items")
            : ""),
      );
    } catch {
      shares.notify(
        tr("无法写入剪贴板，请检查浏览器权限", "Clipboard access denied. Check browser permissions."),
        true,
      );
    }
  }
  function download() {
    if (!files.length)
      return shares.notify(
        tr("请选择文件，文件夹暂不支持打包", "Select files. Folder archives are not supported."),
        true,
      );
    for (const file of files) {
      const a = document.createElement("a");
      a.href = file.path;
      a.download = file.name;
      a.click();
    }
    shares.notify(
      tr("已请求下载 ", "Requested ") +
        files.length +
        tr(" 个文件，请允许浏览器下载多个文件", " downloads. Allow multiple downloads in your browser."),
    );
  }
  function start(mode: Mode) {
    if (!count) return;
    if (mode === "创建分享" && privateFiles.length !== count)
      return shares.notify(tr("请只选择文档区的文件，不含文件夹", "Select individual documents only."), true);
    edit("");
    if (count > 40)
      return shares.notify(
        tr("单次最多处理 40 项，含目录内的文件", "Select up to 40 items, including folder contents."),
        true,
      );
    setFolder(zones[selected[0].category]);
    setError("");
    setRemoveTags(false);
    setAction(mode);
  }
  async function submit() {
    if (!action || busy || !count) return;
    setBusy(true);
    setError("");
    try {
      if (action === "移动") await post("objects/move-many", { keys, target_folder: folder, publish });
      else if (action === "打标签") {
        const tags = draft
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (!tags.length) throw new Error(tr("请输入标签", "Enter a tag"));
        await post("objects/tags", { keys, tags, mode: removeTags ? "remove" : "add" });
      } else if (action === "创建分享") {
        let created = 0,
          skipped = 0;
        const failed: string[] = [];
        for (const { key } of privateFiles) {
          try {
            await api("shares", {
              method: "POST",
              headers: { "Content-Type": "application/json", "If-None-Match": "*" },
              body: JSON.stringify({ key, expiresInDays: 7, password: draft || undefined }),
            });
            created++;
          } catch (e) {
            if (apiCode(e) === "existing_share") skipped++;
            else failed.push(key);
          }
        }
        shares.refresh();
        setBusy(false);
        edit("");
        setAction(undefined);
        change(failed.length ? new Set(failed) : undefined);
        shares.notify(
          tr("新建 ", "Created ") +
            created +
            tr(" 条分享，保留原分享 ", " links. Kept ") +
            skipped +
            tr(" 条", " existing") +
            (failed.length
              ? tr("，失败 ", ", failed ") + failed.length + tr(" 项已保留选择", " items remain selected")
              : tr("，可在分享管理中复制", ". Copy links in Shares.")),
          !!failed.length,
        );
        return;
      } else await post("trash", { keys, confirm: true });
      shares.notify(
        (action === "删除"
          ? tr("已移至回收站", "Moved to trash")
          : action === "打标签" && removeTags
            ? tr("已移除标签", "Tags removed")
            : tr("已", "Done · ") + uiLabel(action)) +
          " " +
          count +
          tr(" 项", " items"),
      );
      change();
      refresh();
    } catch (e) {
      const message = errorText(e);
      setError(
        apiCode(e) === "too_many_objects"
          ? tr(
              "含子项最多处理 40 项，请减少选择。",
              "Up to 40 items including folder contents. Select fewer items.",
            )
          : apiCode(e) === "already_exists"
            ? tr(
                "目标目录已有同名项目，请选择其他目录。",
                "An item with that name already exists. Pick another folder.",
              )
            : message,
      );
      setBusy(false);
    }
  }
  return (
    <>
      <div className="batch-bar glass-chrome" role="toolbar" aria-label={tr("批量管理", "Select")}>
        <button onClick={toggleAll}>
          {all ? tr("取消全选", "Deselect all") : tr("本页全选", "Select page")}
        </button>
        <strong aria-live="polite">
          {tr("已选", "Selected")} {count} {tr("项", "items")}
          {files.length > 0
            ? " · " + sizeLabel(total) + (openFolders ? tr("（不含目录）", "(files only)") : "")
            : ""}
        </strong>
        <button aria-label={tr("退出批量管理", "Exit selection")} onClick={() => change()}>
          <X />
        </button>
      </div>
      {count > 0 &&
        createPortal(
          <div
            className="batch-actions glass-chrome"
            role="toolbar"
            aria-label={tr("批量操作", "Selected items")}
          >
            {selected.every((i) => i.category === "media" && !i.is_folder && supported(i.content_type)) && (
              <button
                className="batch-photo"
                aria-label={tr("批量编辑图片", "Batch edit images")}
                onClick={() => {
                  editImages(selected);
                  change();
                }}
              >
                <Images />
                {tr("编辑", "Edit")}
              </button>
            )}
            <button aria-label={tr("移动", "Move")} onClick={() => start("移动")}>
              <FolderInput />
              {tr("移动", "Move")}
            </button>
            <button aria-label={tr("打标签", "Tag")} onClick={() => start("打标签")}>
              <Tags />
              {tr("标签", "Tags")}
            </button>
            <button aria-label={tr("复制链接", "Copy link")} onClick={() => copy()}>
              <Link2 />
              {tr("复制", "Copy")}
            </button>
            <button aria-label={tr("删除", "Delete")} className="danger" onClick={() => start("删除")}>
              <Trash2 />
              {tr("删除", "Delete")}
            </button>
            <FlowMenu
              label={tr("更多批量操作", "More actions")}
              className="batch-more"
              trigger={<Ellipsis />}
              options={[
                { label: tr("创建分享", "Create share"), icon: Share2, action: () => start("创建分享") },
                { label: tr("复制 Markdown", "Copy Markdown"), icon: FileCode, action: () => copy(true) },
                { label: tr("下载所选文件", "Download selected files"), icon: Download, action: download },
              ]}
            />
          </div>,
          document.body,
        )}
      {action && (
        <dialog
          className="operation glass-sheet batch-dialog"
          ref={dialog}
          aria-label={tr("批量", "Batch ") + uiLabel(action)}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setAction(undefined);
          }}
        >
          <header>
            <h2>
              {uiLabel(action)} {count} {tr("项", "items")}
            </h2>
            <button
              aria-label={tr("取消", "Cancel")}
              disabled={busy}
              className="icon-btn"
              onClick={() => setAction(undefined)}
            >
              <X />
            </button>
          </header>
          {action === "打标签" ? (
            <>
              <label className="unlock">
                <input
                  type="checkbox"
                  checked={removeTags}
                  onChange={(e) => setRemoveTags(e.target.checked)}
                />
                {tr("从所选项目移除标签", "Remove tags from selection")}
              </label>
              <label>
                {removeTags
                  ? tr("移除以下标签，用逗号分隔", "Remove these tags, separated by commas")
                  : tr("追加标签，多个标签用逗号分隔", "Add tags, separated by commas")}
                <input
                  value={draft}
                  disabled={busy}
                  placeholder={tr("例如，合同，待归档", "For example, invoices, pending")}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
            </>
          ) : action === "创建分享" ? (
            <>
              <p>
                {tr(
                  "为每个文件创建一条 7 天有效、允许下载的链接。已有分享保持原样。未设提取码时，知道路径的人都能访问。",
                  "Create a downloadable seven-day link for each file. Existing links are unchanged. Without a passcode anyone who knows the path can open the file.",
                )}
              </p>
              <label>
                {tr("统一提取码（可选）", "Shared passcode (optional)")}
                <input
                  type="password"
                  autoComplete="new-password"
                  maxLength={128}
                  value={draft}
                  disabled={busy}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
            </>
          ) : action === "删除" ? (
            <>
              <p>
                {tr(
                  "所选项目及文件夹内容将移至回收站，仍占用存储空间。关联分享会失效。",
                  "Move these items and their contents to trash. Links will stop working. Storage is still used.",
                )}
              </p>
              <ul>
                {keys.map((key) => (
                  <li key={key}>{key}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <fieldset disabled={busy}>
                <div className="zone-picker">
                  {(["files", "media"] as const).map((z) => (
                    <button key={z} aria-pressed={category === z} onClick={() => setFolder(zones[z])}>
                      {z === "files" ? tr("文档", "Files") : tr("图床", "Media")}
                    </button>
                  ))}
                </div>
                <button disabled={folder === zones[category]} onClick={() => setFolder(parentPrefix(folder))}>
                  <ArrowUp />
                  {folder}
                </button>
                <div className="folder-options">
                  {dirs?.map((dir) => (
                    <button key={dir} disabled={keys.includes(dir)} onClick={() => setFolder(dir)}>
                      <Folder />
                      {dir.slice(folder.length, -1)}
                    </button>
                  ))}
                  {!dirs?.length && (
                    <small>
                      {dirs
                        ? tr("此目录没有子文件夹", "No subfolders here")
                        : error
                          ? ""
                          : tr("正在读取…", "Loading…")}
                    </small>
                  )}
                </div>
              </fieldset>
              {publish && (
                <p className="danger">
                  {tr(
                    "移入图床后，原分享将失效，文件可通过直链公开访问。",
                    "Moving to Media disables previous shares and makes files publicly accessible by URL.",
                  )}
                </p>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {action === "删除" ? (
            <SlideConfirm
              label={tr("滑动以移至回收站", "Slide to move to trash")}
              disabled={busy || !count}
              confirm={submit}
            />
          ) : (
            <button
              className="primary"
              disabled={busy || !count || (action === "移动" && !dirs)}
              onClick={submit}
            >
              {busy
                ? tr("处理中…", "Working…")
                : action === "移动"
                  ? publish
                    ? tr("确认移动并公开", "Move and make public")
                    : tr("移动到这里", "Move here")
                  : tr("确认", "Confirm ") + uiLabel(action)}
            </button>
          )}
        </dialog>
      )}
    </>
  );
}
