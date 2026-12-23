import { useEffect, useState } from "react";
import { ArchiveRestore, Trash2, RefreshCw, Folder, File } from "lucide-react";
import { apiCode, api, post, errorText, dateLabel, sizeLabel } from "../lib/storage";
import { tr } from "../i18n";

type Entry = {
  studio?: number;
  id: string;
  root: string;
  category: "files" | "media";
  count: number;
  bytes: number;
  deleted_at: number;
};
type Bin = { total: number; bytes: number; items: Entry[] };

export function TrashPage({
  refresh,
  notify,
}: {
  refresh: () => void;
  notify: (message: string, error?: boolean) => void;
}) {
  const [data, setData] = useState<Bin>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [offset, page] = useState(0);
  const [version, reload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    fail("");
    api<Bin>("trash?offset=" + offset, { signal: ctrl.signal })
      .then((result) => {
        if (ctrl.signal.aborted) return;
        if (offset && !result.items.length) page(Math.max(0, offset - 40));
        else setData(result);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(errorText(e));
      });
    return () => ctrl.abort();
  }, [version, offset]);
  async function act(item: Entry, purge: boolean) {
    const publish = item.category === "media";
    const warning = purge
      ? tr("永久删除，无法撤销。", "Permanently delete? This cannot be undone.")
      : publish
        ? tr(
            "恢复后图床文件将重新公开，原直链可用。",
            "Restore to public media? Old media URLs will work again.",
          )
        : tr(
            "恢复到原目录？旧分享不会恢复。",
            "Restore to the original folder? Previous shares will stay disabled.",
          );
    if (busy || !window.confirm(warning + "\n" + item.root + " · " + sizeLabel(item.bytes))) return;
    setBusy(true);
    try {
      await post("trash/" + (purge ? "purge" : "restore"), {
        id: item.id,
        confirm: true,
        publish: !purge && publish,
      });
      notify(
        purge ? tr("已永久删除", "Permanently deleted") : tr("已恢复到原目录", "Restored to original folder"),
      );
      reload((n) => n + 1);
      refresh();
    } catch (e) {
      notify(
        item.studio && !purge && apiCode(e) === "already_exists"
          ? tr(
              "原路径有图片，请进入该图的「编辑图片 → 版本」恢复。",
              "This image exists. Use Edit image → History to restore it.",
            )
          : errorText(e),
        true,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bin glass-chrome">
      <header>
        <h2>
          {tr("已删除项目", "Deleted items")}{" "}
          {data && (
            <small>
              {data.total} · {sizeLabel(data.bytes)}
            </small>
          )}
        </h2>
        <button className="icon-btn" aria-label={tr("刷新", "Refresh")} onClick={() => reload((n) => n + 1)}>
          <RefreshCw />
        </button>
      </header>
      <p>
        {tr(
          "保留到你永久删除为止，仍占用 R2 空间。恢复文件不会重新启用分享。",
          "Items use R2 storage until permanently deleted. Restoring files leaves old shares disabled.",
        )}
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">{tr("正在读取…", "Loading…")}</p>
      ) : !data.total ? (
        <div className="empty">
          <Trash2 />
          {tr("回收站为空", "Trash is empty")}
        </div>
      ) : (
        data.items.map((item) => (
          <article key={item.id}>
            {item.root.endsWith("/") ? <Folder /> : <File />}
            <div>
              <strong>{item.root}</strong>
              <small>
                {item.studio ? tr("编辑前版本 · ", "Image revision · ") : ""}
                {dateLabel(item.deleted_at)} · {sizeLabel(item.bytes)} · {item.count}
                {tr(" 项", item.count === 1 ? " item" : " items")}
              </small>
            </div>
            <button disabled={busy} onClick={() => act(item, false)}>
              <ArchiveRestore />
              {tr("恢复", "Restore")}
            </button>
            <button className="danger" disabled={busy} onClick={() => act(item, true)}>
              <Trash2 />
              {tr("永久删除", "Delete forever")}
            </button>
          </article>
        ))
      )}
      {data && data.total > 40 && (
        <nav className="m8-paging glass-pill">
          <button disabled={!offset} onClick={() => page(offset - 40)}>
            {tr("上一页", "Previous")}
          </button>
          <span>{offset / 40 + 1}</span>
          <button disabled={offset + 40 >= data.total} onClick={() => page(offset + 40)}>
            {tr("下一页", "Next")}
          </button>
        </nav>
      )}
    </section>
  );
}
