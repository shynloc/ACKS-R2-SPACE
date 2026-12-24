import { supported } from "../studio/engine";
import { Crop } from "lucide-react";
import { tr } from "../i18n";
import { BatchBar } from "../components/BatchBar";
import type { ShareTools } from "../hooks/useShares";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpDown,
  ChevronDown,
  Ellipsis,
  Eye,
  FileSearch,
  CloudUpload,
  LayoutGrid,
  List,
  Star,
  SlidersHorizontal,
  RefreshCw,
  Settings2,
  ExternalLink,
  Check,
  Square,
  X,
  Bot,
} from "lucide-react";
import { FlowMenu, GlassTabs, type Option } from "../components/glass/Controls";
import { AssetIcon, Preview } from "../components/Asset";
import { Access, QuickCopy, Publication, shortDate, StarButton } from "../components/Publication";
import { type Item, type Zones, dateLabel, sizeLabel, kind } from "../lib/storage";
import { useMediaQuery } from "../hooks/useMediaQuery";
export type Actions = {
  editImage: (item: Item, edit?: boolean) => void;
  batchImages: (items: Item[]) => void;
  shares: ShareTools;
  choose: (item: Item) => void;
  quick: (item: Item) => void;
  details: (item: Item) => void;
  star: (item: Item) => void;
  menu: (item: Item) => Option[];
  manage: (item: Item) => Option[];
  copy: (item: Item, format: string) => void;
  preview: (item: Item) => string;
};
type Paging = ReturnType<typeof import("../hooks/useLibrary").useLibrary>["paging"];
type Props = {
  paging: Paging;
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
const categories: Record<string, string> = {
  all: tr("全部", "All"),
  files: tr("文档区", "Files"),
  media: tr("图床", "Media"),
  html: tr("网页", "Pages"),
  word: "Word",
  pdf: "PDF",
  zip: tr("压缩包", "Archives"),
  book: tr("电子书", "Books"),
  text: tr("文本", "Text"),
  office: tr("办公文档", "Office"),
  image: tr("图片", "Images"),
  video: tr("视频", "Videos"),
  gif: "GIF",
  document: tr("非网页", "Non-HTML"),
};
const policies: Record<string, string> = {
  active: tr("已分享", "Shared"),
  protected: tr("提取码保护", "Protected"),
  private: tr("私有", "Private"),
  soon: tr("即将到期", "Expiring"),
  expired: tr("已过期", "Expired"),
  revoked: tr("已撤销", "Revoked"),
  public: tr("公开直链", "Public URL"),
  agent: tr("开放 Agent 读取", "Agent export enabled"),
};
const sorts: Record<string, string> = {
  recent: tr("最近更新", "Recently updated"),
  oldest: tr("最早更新", "Oldest updates"),
  created: tr("最新创建", "Newest first"),
  first: tr("最早创建", "Oldest first"),
  az: tr("名称升序", "Name A–Z"),
  za: tr("名称降序", "Name Z–A"),
  large: tr("从大到小", "Largest first"),
  small: tr("从小到大", "Smallest first"),
  type: tr("类型升序", "Type A–Z"),
  typeDesc: tr("类型降序", "Type Z–A"),
  visits: tr("访问最多", "Most viewed"),
  fewest: tr("访问最少", "Least viewed"),
  published: tr("最近发布", "Latest publication"),
};
const names = {
  type: tr("类型", "Type"),
  bytes: tr("大小", "Size"),
  time: tr("更新时间", "Updated"),
  access: tr("访问权限", "Access"),
};
const widths = { type: 90, bytes: 96, time: 142, access: 124 };
type Column = keyof typeof names;
const columns = Object.keys(names) as Column[];
const defaults = { density: 48, columns: { type: false, bytes: true, time: true, access: true }, widths };
type Options = typeof defaults;
function initial(): Options {
  try {
    const v = JSON.parse(localStorage.getItem("space.table") || "null");
    if (v?.widths && v.columns && [40, 48, 60].includes(v.density)) return v;
  } catch {}
  return defaults;
}
const blank = { filter: "", state: "", tag: "", since: "", minBytes: "", maxBytes: "", ext: "", keyword: "" };
function Filters({ paging: p, done }: { paging: Paging; done: () => void }) {
  const r = p.params;
  const days = r.has("since")
    ? String(Math.max(1, Math.round((Date.now() / 1000 - Number(r.get("since"))) / 86400)))
    : "";
  return (
    <form
      className="library-filters"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget),
          value = (k: string) => String(data.get(k) || "").trim();
        const bytes = (k: string) => (value(k) ? String(Math.round(Number(value(k)) * 1048576)) : "");
        p.apply({
          filter: value("filter"),
          state: value("state"),
          tag: value("tag"),
          ext: value("ext").replace(/^\./, "").toLowerCase(),
          since: value("days") ? String(Math.floor(Date.now() / 1000) - Number(value("days")) * 86400) : "",
          minBytes: bytes("min"),
          maxBytes: bytes("max"),
        });
        done();
      }}
    >
      {p.page !== "pages" && (
        <label>
          {tr("类型", "Type")}
          <select name="filter" defaultValue={p.filter}>
            {p.types.map((t) => (
              <option key={t} value={t}>
                {categories[t]}
              </option>
            ))}
          </select>
        </label>
      )}
      {p.page !== "media" && (
        <label>
          {tr("访问权限", "Access")}
          <select name="state" defaultValue={r.get("state") || ""}>
            <option value="">{tr("不限", "Any")}</option>
            {Object.entries(policies)
              .filter(([k]) => k !== "public" || ["all", "favorites"].includes(p.page))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </label>
      )}
      <label>
        {tr("更新时间", "Updated")}
        <select name="days" defaultValue={days}>
          <option value="">{tr("不限", "Any")}</option>
          {[1, 7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {d}
              {tr(" 天内", " days")}
            </option>
          ))}
        </select>
      </label>
      <label>
        {tr("标签", "Tag")}
        <input
          name="tag"
          maxLength={64}
          defaultValue={r.get("tag") || ""}
          placeholder={tr("标签名称", "Tag name")}
        />
      </label>
      <label>
        {tr("扩展名", "Extension")}
        <input
          name="ext"
          defaultValue={r.get("ext") || ""}
          pattern="[.]?[A-Za-z0-9]{1,16}"
          placeholder="epub"
        />
      </label>
      {["min", "max"].map((k, i) => (
        <label key={k}>
          {(i ? tr("最大", "Max") : tr("最小", "Min")) + " MiB"}
          <input
            type="number"
            min="0"
            max="4096"
            step="any"
            name={k}
            defaultValue={r.has(k + "Bytes") ? Number(r.get(k + "Bytes")) / 1048576 : ""}
          />
        </label>
      ))}
      <div>
        <button
          type="reset"
          onClick={() => {
            p.apply(blank);
            done();
          }}
        >
          {tr("重置", "Reset")}
        </button>
        <button className="primary">{tr("应用", "Apply")}</button>
      </div>
    </form>
  );
}
export function StoragePage({
  paging: p,
  items,
  more,
  zones,
  pick,
  clear,
  loading,
  error,
  refresh,
  action,
  active,
  grid,
  setGrid,
  home,
  keyword,
}: Props) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const [selection, select] = useState<Set<string>>();
  const [prefs, save] = useState(initial);
  const [panel, setPanel] = useState("");
  const [point, context] = useState<{ x: number; y: number; key: string }>();
  const anchor = useRef<string>("");
  const { page, filter, params, tag, total, limit, offset } = p;
  const gallery = page === "pages";
  const area = page === "all" || page === "favorites";
  const filtered =
    !!keyword ||
    !!tag ||
    !!params.get("state") ||
    !!params.get("since") ||
    !!params.get("minBytes") ||
    !!params.get("maxBytes") ||
    !!params.get("ext") ||
    filter !== p.types[0];
  const range =
    total > limit ? offset + 1 + "–" + (offset + items.length) + " / " + total : total + tr(" 项", " items");
  const tabs = gallery
    ? ["", "active", "private", "agent"]
    : page === "files"
      ? ["all", "html", "office", "book", "zip"]
      : page === "media"
        ? p.types
        : ["all", "files", "media"];
  const tabLabel = (t: string) =>
    gallery
      ? t === "agent"
        ? "Agent"
        : t === "active"
          ? tr("已发布", "Live")
          : t === "private"
            ? tr("私有", "Private")
            : tr("全部", "All")
      : categories[t];
  const tab = gallery ? params.get("state") || "" : filter;
  const change = (value: Options) => {
    save(value);
    try {
      localStorage.setItem("space.table", JSON.stringify(value));
    } catch {}
  };
  function mark(item: Item, shift = false, ctrl = false) {
    if (!selection) clear();
    const next = new Set(selection || (ctrl && active ? [active.key] : []));
    const from = items.findIndex((r) => r.key === (selection ? anchor.current : active?.key)),
      to = items.indexOf(item);
    if (shift && from >= 0)
      for (const r of items.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(r.key);
    else {
      if (next.has(item.key)) next.delete(item.key);
      else next.add(item.key);
      anchor.current = item.key;
    }
    select(next);
  }
  function choose(item: Item, e: MouseEvent) {
    if (selection || e.shiftKey || e.ctrlKey || e.metaKey) mark(item, e.shiftKey, e.ctrlKey || e.metaKey);
    else action.choose(item);
  }
  function all() {
    clear();
    select(new Set(items.map((i) => i.key)));
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open],[role=menu]") ||
        (e.target as Element)?.closest("input,textarea,select,[contenteditable]")
      )
        return;
      if (e.key === "Escape") setPanel("");
      if (selection || panel) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && items.length) {
        e.preventDefault();
        all();
        return;
      }
      if ((e.target as Element)?.closest("button:not(.hit),a")) return;
      const current = items.find((i) => i.key === (e.target as HTMLElement)?.dataset?.key) || active;
      if (current && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        action.quick(current);
      }
      if (current && e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) action.star(current);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next =
          items[
            Math.max(
              0,
              Math.min(items.length - 1, items.indexOf(current!) + (e.key === "ArrowDown" ? 1 : -1)),
            )
          ];
        if (next) {
          action.choose(next);
          document.querySelectorAll<HTMLElement>(".storage-body .hit")[items.indexOf(next)]?.focus();
        }
      }
    }
    if (!mobile) window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  const toggle = (id: string) => setPanel(panel === id ? "" : id);
  const wrapperStyle = {
    "--height": prefs.density + "px",
    ...Object.fromEntries(
      columns.map((k) => ["--col-" + k, prefs.columns[k] ? prefs.widths[k] + "px" : "0px"]),
    ),
  } as CSSProperties;
  const sub = area || home || keyword || tag;
  const countText = loading ? "" : range;
  function menu(item: Item) {
    return (
      <FlowMenu
        label={item.name + tr(" 更多操作", " More actions")}
        contextPoint={point?.key === item.key ? point : undefined}
        trigger={<Ellipsis />}
        options={action.menu(item)}
      />
    );
  }
  return (
    <section
      className={"asset-browser" + (home ? " recent-files" : "")}
      style={wrapperStyle}
      data-hidden={columns.filter((k) => !prefs.columns[k]).join(" ")}
    >
      {selection && zones ? (
        <BatchBar
          editImages={action.batchImages}
          rows={items}
          selected={items.filter((i) => selection.has(i.key))}
          change={select}
          zones={zones}
          shares={action.shares}
          refresh={refresh}
        />
      ) : (
        !home && (
          <>
            <div className="library-toolbar">
              <div className="segments">
                {tabs.map((t) => (
                  <button
                    type="button"
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => p.apply(gallery ? { state: t } : { filter: t })}
                  >
                    {tabLabel(t)}
                  </button>
                ))}
              </div>
              <div className="bar-actions">
                <small>{countText}</small>
                {items.length > 0 && (
                  <button
                    className="select-items"
                    aria-label={tr("批量管理", "Select")}
                    onClick={() => {
                      clear();
                      select(new Set());
                    }}
                  >
                    <Square />
                    {tr("选择", "Select")}
                  </button>
                )}
                <button
                  className="bar-filter"
                  aria-label={tr("筛选", "Filter")}
                  aria-expanded={panel === "filter"}
                  onClick={() => toggle("filter")}
                >
                  <SlidersHorizontal />
                  <span>{tr("筛选", "Filter")}</span>
                </button>
                <button
                  className="bar-sort"
                  aria-label={tr("排序", "Sort")}
                  aria-expanded={panel === "sort"}
                  onClick={() => toggle("sort")}
                >
                  <ArrowUpDown />
                  <span>{sorts[p.sort]}</span>
                  <ChevronDown />
                </button>
                <GlassTabs
                  embedded
                  compact
                  label={tr("视图", "View")}
                  index={Number(grid)}
                  onChange={(i) => setGrid(!!i)}
                  choices={[
                    { label: tr("列表", "List"), icon: List },
                    { label: tr("网格", "Grid"), icon: LayoutGrid },
                  ]}
                />
                {!grid && !mobile && (
                  <button
                    aria-label={tr("列表设置", "List options")}
                    title={tr("列表设置", "List options")}
                    aria-expanded={panel === "columns"}
                    onClick={() => toggle("columns")}
                  >
                    <Settings2 />
                  </button>
                )}
                {!mobile && (
                  <button aria-label={tr("刷新", "Refresh")} onClick={refresh}>
                    <RefreshCw />
                  </button>
                )}
                {more && (
                  <FlowMenu
                    className="icon-btn"
                    label={tr("更多", "More")}
                    trigger={<Ellipsis />}
                    options={more}
                  />
                )}
              </div>
            </div>
            {panel && (
              <div className="library-popover glass-sheet">
                {panel === "filter" ? (
                  <Filters paging={p} done={() => setPanel("")} />
                ) : panel === "sort" ? (
                  <div className="library-options">
                    <select
                      aria-label={tr("排序方式", "Sort order")}
                      value={p.sort}
                      onChange={(e) => p.setSort(e.target.value)}
                    >
                      {Object.entries(sorts).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                    {!gallery && (
                      <label>
                        <input
                          type="checkbox"
                          checked={p.pin}
                          onChange={(e) => p.apply({ pin: e.target.checked ? "1" : "0" })}
                        />
                        {tr("文件夹置顶", "Folders first")}
                      </label>
                    )}
                  </div>
                ) : (
                  <div className="library-options">
                    <select
                      aria-label={tr("列表密度", "Density")}
                      value={prefs.density}
                      onChange={(e) => change({ ...prefs, density: +e.target.value })}
                    >
                      {[40, 48, 60].map((n, i) => (
                        <option key={n} value={n}>
                          {[tr("紧凑", "Compact"), tr("标准", "Standard"), tr("宽松", "Relaxed")][i]}
                        </option>
                      ))}
                    </select>
                    {columns.map((k) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          checked={prefs.columns[k]}
                          onChange={(e) =>
                            change({ ...prefs, columns: { ...prefs.columns, [k]: e.target.checked } })
                          }
                        />
                        {names[k]}
                      </label>
                    ))}
                    <button onClick={() => change(defaults)}>{tr("恢复默认", "Restore defaults")}</button>
                  </div>
                )}
                <button className="icon-btn" onClick={() => setPanel("")} aria-label={tr("关闭", "Close")}>
                  <X />
                </button>
              </div>
            )}
            {filtered && (
              <div className="active-filters">
                <span>
                  {[
                    keyword && "“" + keyword + "”",
                    tag && "#" + tag,
                    filter !== "all" && categories[filter],
                    policies[params.get("state") || ""],
                    params.get("ext"),
                    params.has("since") && tr("时间范围", "Date range"),
                    (params.has("minBytes") || params.has("maxBytes")) && tr("文件大小", "File size"),
                    countText,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <button onClick={() => p.apply(blank)}>{tr("清除筛选", "Clear filters")} ×</button>
              </div>
            )}
            {page === "media" && (
              <small className="public-note">
                {tr("图床文件可通过直链公开访问", "Anyone with a media link can open it")}
              </small>
            )}
            {mobile && area && (
              <div className="library-links">
                <Link to="/admin/files">{tr("文档目录", "Documents")}</Link>
                <Link to="/admin/pages">{tr("网页", "Pages")}</Link>
                <Link to="/admin/favorites">{tr("收藏", "Favorites")}</Link>
              </div>
            )}
          </>
        )
      )}
      <div className="storage-body">
        {error ? (
          <div className="empty solid-content" role="alert">
            {error}
            <button onClick={refresh}>{tr("重试", "Retry")}</button>
          </div>
        ) : loading ? (
          <p role="status">{tr("正在读取…", "Loading…")}</p>
        ) : !items.length ? (
          filtered || offset || page === "favorites" ? (
            <div className="empty solid-content">
              <FileSearch />
              {page === "favorites" && !filtered
                ? tr("点击文件旁的星标即可收藏", "Star a file to save it here")
                : tr("没有匹配的项目", "No matching items")}
              {page === "favorites" && !filtered ? (
                <Link to="/admin/all">{tr("浏览全部资产", "Browse all assets")}</Link>
              ) : (
                <button onClick={() => p.apply(blank)}>{tr("清除筛选", "Clear filters")}</button>
              )}
            </div>
          ) : (
            <button className="empty pick-files glass-chrome" onClick={pick}>
              <CloudUpload />
              <strong>
                {page === "media" ? tr("点击上传图片", "Choose images") : tr("点击上传文件", "Choose files")}
              </strong>
              <span>
                {page === "media"
                  ? tr("图片直链公开可读", "Media links are public")
                  : tr("文档默认私有", "Documents are private by default")}
              </span>
            </button>
          )
        ) : (
          <div className={grid ? (gallery ? "page-grid" : "asset-grid") : "asset-list glass-chrome"}>
            {!grid && (
              <div className="asset-line columns">
                <button
                  className="select-page"
                  aria-label={tr("全选本页", "Select page")}
                  onClick={() => (selection?.size === items.length ? select(undefined) : all())}
                >
                  {selection?.size === items.length ? <Check /> : <Square />}
                </button>
                <button onClick={() => p.setSort(p.sort === "az" ? "za" : "az")}>{tr("名称", "Name")}</button>
                {columns.map((k) => (
                  <div className={"column-heading col-" + k} key={k}>
                    <span
                      role="separator"
                      title={tr("拖动调整列宽", "Drag to resize")}
                      onPointerDown={(e) => {
                        const start = e.clientX,
                          width = prefs.widths[k];
                        e.currentTarget.setPointerCapture(e.pointerId);
                        e.currentTarget.onpointermove = (ev) =>
                          change({
                            ...prefs,
                            widths: {
                              ...prefs.widths,
                              [k]: Math.min(
                                210,
                                Math.max(k === "type" ? 65 : 90, width + start - ev.clientX),
                              ),
                            },
                          });
                        e.currentTarget.onlostpointercapture = () => {
                          (e.target as HTMLElement).onpointermove = null;
                        };
                      }}
                    />
                    <button
                      onClick={() =>
                        k === "access"
                          ? toggle("filter")
                          : p.setSort(
                              k === "type"
                                ? p.sort === "type"
                                  ? "typeDesc"
                                  : "type"
                                : k === "bytes"
                                  ? p.sort === "large"
                                    ? "small"
                                    : "large"
                                  : p.sort === "recent"
                                    ? "oldest"
                                    : "recent",
                            )
                      }
                    >
                      {names[k]}
                    </button>
                  </div>
                ))}
                <span />
              </div>
            )}
            {items.map((item) => {
              const folder = !!item.is_folder;
              const chosen = selection ? selection.has(item.key) : active?.key === item.key;
              const share = action.shares.byKey.get(item.key),
                live = share?.status === "active" ? share : undefined;
              const selectBox = (
                <button
                  className="row-select"
                  role="checkbox"
                  aria-checked={selection?.has(item.key) ?? false}
                  aria-label={tr("选择 ", "Select ") + item.name}
                  onClick={(e) => mark(item, e.shiftKey)}
                >
                  {selection?.has(item.key) ? <Check /> : <Square />}
                </button>
              );
              const badge = item.category === "files" ? tr("文档", "Files") : tr("图床", "Media");
              const place =
                badge +
                (item.parent_prefix.slice(item.parent_prefix.indexOf("/") + 1)
                  ? "/" + item.parent_prefix.slice(item.parent_prefix.indexOf("/") + 1, -1)
                  : "");
              const meta = [
                folder ? item.count + tr(" 项", " items") : grid || mobile ? sizeLabel(item.size) : "",
                mobile && !area ? shortDate(item.updated_at) : "",
                sub ? place : "",
                item.tags?.map((t) => "#" + t).join(" "),
              ]
                .filter(Boolean)
                .join(" · ");
              const rightClick = (e: MouseEvent) => {
                if (!mobile && !selection) {
                  e.preventDefault();
                  context({ key: item.key, x: e.clientX, y: e.clientY });
                }
              };
              if (gallery && grid)
                return (
                  <div className="page-wrap" key={item.key + item.etag} onContextMenu={rightClick}>
                    <Publication
                      item={item}
                      action={action}
                      selected={chosen}
                      menu={!selection ? menu(item) : undefined}
                      selecting={!!selection}
                      onSelect={(e) => choose(item, e)}
                    />
                    {selectBox}
                  </div>
                );
              return (
                <div
                  key={item.key}
                  className={"asset " + (grid ? "tile" : "asset-line") + (chosen ? " selected" : "")}
                  onContextMenu={rightClick}
                >
                  <button
                    className="hit"
                    data-key={item.key}
                    aria-label={item.name}
                    title={item.name + " · " + place}
                    aria-pressed={chosen}
                    onClick={(e) => choose(item, e)}
                    onDoubleClick={() => !selection && action.quick(item)}
                  />
                  {grid && (
                    <div className="thumb">
                      <Preview item={item} />
                      {!selection && item.category === "media" && supported(item.content_type) && (
                        <button
                          className="photo-edit glass-pill"
                          title={tr("编辑图片", "Edit image")}
                          aria-label={tr("编辑图片 ", "Edit image ") + item.name}
                          onClick={() => action.editImage(item)}
                        >
                          <Crop />
                        </button>
                      )}
                    </div>
                  )}
                  {selectBox}
                  <div className="asset-name">
                    {!grid && <AssetIcon item={item} />}
                    {!!item.starred && <Star className="is-starred" fill="currentColor" />}
                    <div>
                      <strong title={item.name}>{item.name}</strong>
                      {meta && <small title={meta}>{meta}</small>}
                    </div>
                  </div>
                  {!grid && (
                    <>
                      <span className="type col-type">
                        {kind(item) === "文件夹"
                          ? tr("文件夹", "Folder")
                          : kind(item) === "图片"
                            ? tr("图片", "Image")
                            : kind(item) === "视频"
                              ? tr("视频", "Video")
                              : kind(item)}
                      </span>
                      <span className="bytes col-bytes">{folder ? "—" : sizeLabel(item.size)}</span>
                      <time className="col-time" title={dateLabel(item.updated_at)}>
                        {shortDate(item.updated_at)}
                      </time>
                    </>
                  )}
                  <div className="col-access">{!selection && <Access item={item} action={action} />}</div>
                  <div className="inline-tools">
                    {!selection && (
                      <>
                        <div className="row-quick">
                          {!grid && item.category === "media" && supported(item.content_type) && (
                            <button
                              type="button"
                              title={tr("编辑图片", "Edit image")}
                              className="mini-action"
                              onClick={() => action.editImage(item)}
                            >
                              <Crop />
                            </button>
                          )}
                          <StarButton item={item} action={action} />
                          {live && (
                            <button
                              className="mini-action"
                              title={tr("以访客身份查看", "View as visitor")}
                              aria-label={tr("以访客身份查看", "View as visitor")}
                              onClick={() => {
                                const web = action.shares.published.get(item.key);
                                window.open(
                                  web?.renderMode === "interactive" ? web.url : live.url,
                                  "_blank",
                                  "noopener,noreferrer",
                                );
                              }}
                            >
                              <ExternalLink />
                            </button>
                          )}
                          {!live && (
                            <button
                              className="mini-action"
                              title={tr("打开", "Open")}
                              aria-label={tr("打开", "Open")}
                              onClick={() => action.quick(item)}
                            >
                              <Eye />
                            </button>
                          )}
                          {live?.pageUrl && live.allowDownload && (
                            <button
                              type="button"
                              className="mini-action"
                              title={tr("复制给 Agent", "Copy for Agent")}
                              aria-label={tr("复制给 Agent", "Copy for Agent")}
                              onClick={() => action.shares.copyAgent(live)}
                            >
                              <Bot />
                            </button>
                          )}
                        </div>
                        <QuickCopy item={item} action={action} />
                        {menu(item)}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {!home && !selection && (offset > 0 || p.hasNext) && (
        <nav className="m8-paging glass-pill">
          <button disabled={!offset} onClick={() => p.move(-1)}>
            {tr("上一页", "Previous")}
          </button>
          <span>{range}</span>
          <button disabled={!p.hasNext} onClick={() => p.move(1)}>
            {tr("下一页", "Next")}
          </button>
        </nav>
      )}
    </section>
  );
}
