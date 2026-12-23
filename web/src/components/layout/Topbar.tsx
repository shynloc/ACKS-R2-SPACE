import { tr } from "../../i18n";
import { Link } from "react-router-dom";
import { ChevronRight, LayoutGrid, List, PanelRight, Plus, Search, X, ChevronDown } from "lucide-react";
import { GlassTabs, FlowMenu, type Option } from "../glass/Controls";
import { FileSearch } from "../FileSearch";
import { useEffect, useState } from "react";

type Tools = {
  title: string;
  root: string;
  prefix: string;
  relative: string;
  grid: boolean;
  setGrid: (grid: boolean) => void;
  options: Option[];
  selected: boolean;
  open: boolean;
  toggle: () => void;
  library: boolean;
};
export function Topbar({
  title,
  root,
  prefix,
  relative,
  grid,
  setGrid,
  options,
  selected,
  open,
  toggle,
  library,
}: Tools) {
  const parts = relative.split("/").filter(Boolean);
  return (
    <header className="topbar glass-chrome">
      <nav className="crumbs" aria-label={tr("当前位置", "Current location")}>
        <Link to={root}>{title}</Link>
        {prefix && (
          <>
            <ChevronRight />
            <Link to={root}>{prefix}</Link>
          </>
        )}
        {parts.map((name, i) => (
          <span key={i}>
            <ChevronRight />
            <Link
              to={
                root +
                "/" +
                parts
                  .slice(0, i + 1)
                  .map(encodeURIComponent)
                  .join("/")
              }
            >
              {name}
            </Link>
          </span>
        ))}
      </nav>
      <FileSearch />
      {library && (
        <GlassTabs
          label={tr("视图", "View")}
          embedded
          compact
          index={Number(grid)}
          onChange={(i) => setGrid(!!i)}
          choices={[
            { label: tr("列表", "List"), icon: List },
            { label: tr("网格", "Grid"), icon: LayoutGrid },
          ]}
        />
      )}
      <FlowMenu
        className="primary upload"
        options={options}
        label={tr("上传 / 新建", "Upload / New")}
        trigger={
          <>
            <Plus />
            <span>{tr("上传 / 新建", "Upload / New")}</span>
            <ChevronDown />
          </>
        }
      />
      {library && (
        <button
          type="button"
          aria-label={tr("详情面板", "Details panel")}
          aria-expanded={open}
          disabled={!selected}
          className="icon-btn"
          title={
            selected
              ? tr("切换详情", "Toggle details")
              : tr("选择文件后查看详情", "Select a file to see details")
          }
          onClick={toggle}
        >
          <PanelRight />
        </button>
      )}
    </header>
  );
}

export function LargeTitleNav({
  pickImages,
  title,
  relative,
  root,
  options,
  searching,
  setSearching,
}: Pick<Tools, "title" | "relative" | "root" | "options"> & {
  pickImages?: () => void;
  searching: boolean;
  setSearching: (value: boolean) => void;
}) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    function onScroll() {
      // The two header heights differ by about 32px. Avoid repeatedly toggling
      // when the browser restores scroll position after a dialog closes.
      setSmall((collapsed) => window.scrollY > (collapsed ? 4 : 44));
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const parts = relative.split("/").filter(Boolean);
  return (
    <div className="mobile-head">
      <header className={small ? "small glass-chrome" : "glass-chrome"}>
        {parts.length > 0 && (
          <Link
            aria-label={tr("上一级", "Parent folder")}
            to={root + "/" + parts.slice(0, -1).map(encodeURIComponent).join("/")}
          >
            <ChevronRight />
          </Link>
        )}
        <h1>{parts.at(-1) || title}</h1>
        <button
          className="round"
          aria-label={tr("搜索 / 筛选", "Search / filter")}
          aria-expanded={searching}
          onClick={() => {
            window.scrollTo(0, 0);
            setSearching(!searching);
          }}
        >
          {searching ? <X /> : <Search />}
        </button>
        {pickImages ? (
          <button
            type="button"
            className="round"
            aria-label={tr("上传图片", "Upload images")}
            onClick={pickImages}
          >
            <Plus />
          </button>
        ) : (
          <FlowMenu
            className="round"
            label={tr("上传 / 新建", "Upload / New")}
            options={options}
            trigger={<Plus />}
          />
        )}
      </header>
      {searching && <FileSearch mobile />}
    </div>
  );
}
