import { uiLabel, tr } from "../i18n";
import { BatchBar } from "../components/BatchBar";
import type { ShareTools } from "../hooks/useShares";
import { useRef, useState } from "react";
import {
  Share2,
  Check,
  ListChecks,
  ArrowDownWideNarrow,
  ArrowUpAZ,
  ArrowDownAZ,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Eye,
  FileSearch,
  CloudUpload,
  HardDrive,
  Link2Off,
  Link2,
  LockKeyhole,
  RefreshCw,
  LayoutGrid,
  List,
} from "lucide-react";
import { GlassTabs, FlowMenu, type Option } from "../components/glass/Controls";
import { AssetIcon, Preview } from "../components/Asset";
import { type Item, type Zones, dateLabel, sizeLabel, kind } from "../lib/storage";
import { useMediaQuery } from "../hooks/useMediaQuery";

export type Actions = {
  shares: ShareTools;
  choose: (item: Item) => void;
  menu: (item: Item) => Option[];
  manage: (item: Item) => Option[];
  copy: (item: Item, format: string) => void;
  preview: (item: Item) => string;
};
const sorts = [
  {
    label: tr("最近更新", "Recently updated"),
    icon: CalendarDays,
  },
  {
    label: tr("名称升序", "Name A–Z"),
    icon: ArrowUpAZ,
  },
  {
    label: tr("名称降序", "Name Z–A"),
    icon: ArrowDownAZ,
  },
  { label: tr("大小降序", "Largest first"), icon: HardDrive, compare: (a: Item, b: Item) => b.size - a.size },
  {
    label: tr("大小升序", "Smallest first"),
    icon: HardDrive,
  },
];
type Props = {
  paging: ReturnType<typeof import("../hooks/useLibrary").useLibrary>["paging"];
  items: Item[];
  zones?: Zones;
  clear: () => void;
  more?: Option[];
  pick: () => void;
  loading: boolean;
  error: string;
  refresh: () => void;
  action: Actions;
  active?: Item;
  grid: boolean;
  scope: string;
  keyword: string;
  setGrid: (grid: boolean) => void;
  home: boolean;
  searching: boolean;
};
export function StoragePage({
  paging,
  more,
  zones,
  clear,
  items,
  pick,
  loading,
  error,
  refresh,
  action,
  active,
  grid,
  scope,
  keyword,
  setGrid,
  home,
  searching,
}: Props) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const { sort, setSort, filter, setFilter, tag, offset, hasNext, move, limit } = paging;
  const media = scope === "media";
  const labels = media
    ? ["全部", "图片", "视频", "GIF"]
    : scope === "files"
      ? ["全部", "HTML", "Word", "PDF", "ZIP"]
      : ["全部", "文档", "媒体"];
  const rows = items;
  const range = rows.length ? String(offset + 1) + "–" + (offset + rows.length) : "0";
  const [selection, select] = useState<Set<string>>();
  const anchor = useRef<string | undefined>(undefined);
  function choose(item: Item, e: React.MouseEvent) {
    if (home || (!selection && !e.shiftKey && !e.ctrlKey && !e.metaKey)) return action.choose(item);
    if (!selection) clear();
    const next = new Set(selection);
    const from = rows.findIndex((r) => r.key === (selection ? anchor.current : active?.key));
    if (e.shiftKey && from >= 0) {
      const to = rows.indexOf(item);
      for (const row of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(row.key);
    } else {
      if (next.has(item.key)) next.delete(item.key);
      else next.add(item.key);
      anchor.current = item.key;
    }
    select(next);
  }
  return (
    <>
      {selection && zones ? (
        <BatchBar
          rows={rows}
          selected={rows.filter((i) => selection.has(i.key))}
          change={select}
          zones={zones}
          shares={action.shares}
          refresh={refresh}
        />
      ) : (
        <div className="tools">
          {home ? (
            <h2>{tr("最近更新", "Recently updated")}</h2>
          ) : (
            (!mobile || searching || !media) && (
              <GlassTabs
                label={tr("类型筛选", "Filter by type")}
                choices={labels.map((label) => ({ label: uiLabel(label) }))}
                index={filter}
                onChange={setFilter}
              />
            )
          )}
          {mobile && media && !searching && (
            <span className="result-count">
              {filter ? uiLabel(labels[filter]) : tr("全部媒体", "All media")} · {range}
            </span>
          )}
          <div className="sorters">
            {!mobile && <span>{loading ? "" : range}</span>}
            {!home && !!rows.length && zones && (
              <button
                aria-label={tr("批量管理", "Select")}
                title={tr("批量管理", "Select")}
                className="batch-start glass-pill"
                onClick={() => {
                  clear();
                  anchor.current = undefined;
                  select(new Set());
                }}
              >
                <ListChecks />
                <span>{tr("批量管理", "Select")}</span>
              </button>
            )}
            {!home && (
              <FlowMenu
                label={tr("排序 · ", "Sort · ") + sorts[sort].label}
                className="sort glass-pill"
                trigger={
                  <>
                    <ArrowDownWideNarrow />
                    <span>{sorts[sort].label}</span>
                    <ChevronDown />
                  </>
                }
                options={sorts.map(({ label, icon }, i) => ({
                  label,
                  icon,
                  active: i === sort,
                  action: () => setSort(i),
                }))}
              />
            )}
            {more && (
              <FlowMenu
                className="icon-btn glass-pill"
                label={tr("更多", "More")}
                trigger={<Ellipsis />}
                options={more}
              />
            )}
            {mobile && searching && (
              <button
                aria-label={tr("切换视图", "Switch view")}
                className="icon-btn"
                onClick={() => setGrid(!grid)}
              >
                {grid ? <List /> : <LayoutGrid />}
              </button>
            )}
            {!mobile && (
              <button
                aria-label={tr("刷新", "Refresh")}
                title={tr("刷新", "Refresh")}
                className="icon-btn"
                onClick={refresh}
              >
                <RefreshCw />
              </button>
            )}
          </div>
        </div>
      )}
      {tag && (
        <button className="tag-filter glass-pill" onClick={paging.clearTag}>
          #{tag} · {tr("清除筛选", "Clear filter")} ×
        </button>
      )}
      {keyword && (
        <p className="query-title">
          “{keyword}
          {tr("” 的搜索结果", "” search results")}
        </p>
      )}
      <div className="storage-body" key={JSON.stringify([grid, filter, sort])}>
        {error ? (
          <div className="empty solid-content" role="alert">
            <p>{error}</p>
            <button className="primary" onClick={refresh}>
              {tr("重试", "Retry")}
            </button>
          </div>
        ) : loading ? (
          <div className="empty solid-content loading" role="status">
            {tr("正在读取…", "Loading…")}
          </div>
        ) : !rows.length && offset ? (
          <p className="query-title">
            {tr("本页已空，请返回上一页。", "This page is empty. Go back one page.")}
          </p>
        ) : !rows.length ? (
          <button type="button" className="empty pick-files glass-chrome" onClick={pick}>
            {filter || keyword || tag ? (
              <>
                <FileSearch />
                {tr("没有匹配的项目 · 点击上传", "No matches · click to upload")}
              </>
            ) : (
              <>
                <CloudUpload />
                <strong>
                  {media ? tr("点击上传图片", "Choose images") : tr("点击上传文件", "Choose files")}
                </strong>
                <span>
                  {mobile
                    ? media
                      ? tr("从设备选择图片", "Choose images on your device")
                      : tr("从设备选择文件", "Choose files on your device")
                    : tr("或将文件和文件夹拖到这里", "or drop files and folders here")}
                </span>
              </>
            )}
          </button>
        ) : (
          // Mount a fresh surface so the optics observer sees the list after loading.
          <div key="results" className={grid ? "asset-grid" : "asset-list glass-chrome"}>
            {!grid && (
              <div className="asset-line columns">
                <span>{tr("名称", "Name")}</span>
                <span>{tr("类型", "Type")}</span>
                <span>{tr("大小", "Size")}</span>
                <span>{tr("更新时间", "Updated")}</span>
                <span>{tr("分享状态", "Sharing")}</span>
                <span />
              </div>
            )}
            {rows.map((item) => {
              const chosen = selection ? selection.has(item.key) : active?.key === item.key;
              const type = kind(item);
              const folder = !!item.is_folder;
              const share = action.shares.byKey.get(item.key);
              const shared = share?.status === "active";
              const badge = action.shares.error
                ? tr("状态未知", "Unknown")
                : !action.shares.loaded
                  ? tr("读取中", "Loading")
                  : !shared
                    ? tr("未分享", "Private")
                    : share.requiresPassword
                      ? tr("加密分享", "Protected")
                      : tr("已分享", "Shared");
              const count =
                item.count === undefined
                  ? tr("文件夹", "Folder")
                  : item.count + tr(" 项", item.count === 1 ? " item" : " items");
              return (
                <div
                  className={`asset ${grid ? "tile" : "asset-line"} ${chosen ? "selected" : ""}`}
                  key={item.key}
                >
                  <button
                    className="hit"
                    aria-label={item.name}
                    title={item.name}
                    aria-pressed={chosen}
                    onClick={(e) => choose(item, e)}
                  />
                  {grid && (
                    <div className="thumb">
                      <Preview item={item} />
                      {!selection && (!folder || item.category === "files") && !mobile && (
                        <div className="quick glass-badge">
                          {item.category === "files" ? (
                            <button onClick={() => action.shares.open(item)}>{tr("分享", "Share")}</button>
                          ) : (
                            [tr("直链", "URL"), "Markdown", "HTML"].map((label) => (
                              <button key={label} onClick={() => action.copy(item, label)}>
                                {label === "Markdown" ? "MD" : label}
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="asset-name">
                    {!grid && <AssetIcon item={item} />}
                    <div>
                      <strong>{item.name}</strong>
                      {folder ? (
                        <small>{count}</small>
                      ) : grid || mobile ? (
                        <small>
                          {sizeLabel(item.size)} · {dateLabel(item.updated_at, true)}
                        </small>
                      ) : null}
                      {Array.isArray(item.tags) && !!item.tags.length && (
                        <small title={item.tags.join(" · ")}>{item.tags.map((t) => "#" + t).join(" ")}</small>
                      )}
                      {keyword && <small>{item.parent_prefix}</small>}
                    </div>
                    {!selection &&
                      !grid &&
                      type === "HTML" &&
                      item.category === "files" &&
                      action.preview(item) && (
                        <a
                          className="preview-link"
                          href={action.preview(item)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Eye />
                          {tr("预览", "Preview")}
                        </a>
                      )}
                  </div>
                  {!grid && (
                    <>
                      <span className="type">{uiLabel(type)}</span>
                      <span className="bytes">{folder ? "—" : sizeLabel(item.size)}</span>
                      <time>{dateLabel(item.updated_at)}</time>
                      {!selection && item.category === "files" ? (
                        <button
                          className={"share-status" + (shared ? " live" : "")}
                          onClick={() => action.shares.open(item)}
                          aria-label={item.name + " " + badge}
                        >
                          {shared ? share.requiresPassword ? <LockKeyhole /> : <Link2 /> : <Link2Off />}
                          {badge}
                        </button>
                      ) : (
                        <span className="share-status">
                          {selection ? "" : !folder ? tr("公开直链", "Public URL") : "—"}
                        </span>
                      )}
                    </>
                  )}
                  {!selection && mobile && folder && item.category === "files" && (
                    <button
                      className="folder-share"
                      aria-label={tr("分享文件夹 ", "Share folder ") + item.name}
                      onClick={() => action.shares.open(item)}
                    >
                      {shared ? <Link2 /> : <Share2 />}
                    </button>
                  )}
                  {selection ? (
                    <span className="batch-mark">{chosen && <Check />}</span>
                  ) : mobile ? (
                    grid ? null : (
                      <ChevronRight className="next" />
                    )
                  ) : (
                    <FlowMenu
                      label={item.name + tr(" 更多操作", " More actions")}
                      trigger={<Ellipsis />}
                      options={action.menu(item)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {!home && !selection && !loading && !error && (offset > 0 || hasNext) && (
        <nav className="m8-paging glass-pill" aria-label={tr("文件分页", "File pages")}>
          <button disabled={!offset} onClick={() => move(-1)}>
            {tr("上一页", "Previous")}
          </button>
          <span>
            {tr("第 ", "Page ")}
            {Math.floor(offset / limit) + 1}
            {tr(" 页", "")}
          </span>
          <button disabled={!hasNext} onClick={() => move(1)}>
            {tr("下一页", "Next")}
          </button>
        </nav>
      )}
    </>
  );
}
