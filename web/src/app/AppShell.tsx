import { tr } from "../i18n";
import { Share2 } from "lucide-react";
import { useShares } from "../hooks/useShares";
import { ShareDialog } from "../components/ShareDialog";
import { TrashPage } from "../pages/TrashPage";
import { SharesPage } from "../pages/SharesPage";
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import {
  Upload,
  CircleCheck,
  TriangleAlert,
  FolderUp,
  Globe,
  FolderPlus,
  Download,
  Link2,
  Info,
  Pencil,
  FolderInput,
  Tags,
  Trash2,
  Eye,
} from "lucide-react";
import { titleForPath } from "./nav";
import { Sidebar } from "../components/layout/Sidebar";
import { Topbar, LargeTitleNav } from "../components/layout/Topbar";
import { MobileTabBar } from "../components/layout/MobileTabBar";
import { Inspector } from "../components/layout/Inspector";
import { Settings } from "../pages/Settings";
import { UploadArea } from "../components/UploadArea";
import { UploadCenter, type Queue } from "../components/UploadCenter";
import { Scene } from "../components/Scene";
import { usePresence } from "../hooks/usePresence";
import { picked, type Source } from "../lib/upload";
import { Operations, type Operation } from "../components/Operations";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useTheme } from "../hooks/useTheme";
import { useLibrary } from "../hooks/useLibrary";
import { StoragePage, type Actions } from "../pages/StoragePage";
import { Account } from "../pages/Account";
import { link, type Item } from "../lib/storage";
import type { Option } from "../components/glass/Controls";

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
export function AppShell() {
  const mobile = useMediaQuery("(max-width:767px)");
  const tablet = useMediaQuery("(min-width:768px) and (max-width:1023px)");
  const theme = useTheme();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const keyword = params.get("keyword")?.trim() || "";
  const [page, ...path] = pathname.slice(7).split("/");
  const scope = page === "files" || page === "media" ? page : page === "all" || !page ? "all" : null;
  const category = scope === "media" ? "media" : "files";
  const relative = scope && scope !== "all" && path.length ? path.filter(Boolean).map(decode).join("/") : "";
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const library = useLibrary(scope, relative ? relative + "/" : "", keyword, revision, page);
  const prefix = (library.zones?.[category] || category + "/") + (relative ? relative + "/" : "");
  const [collapsed, setCollapsed] = useState(false);
  const [views, setViews] = useState<Record<string, boolean>>({ media: true });
  const grid = views[page] ?? false;
  const setGrid = (grid: boolean) => setViews({ ...views, [page]: grid });
  const [selected, setSelected] = useState<Item>();
  const [open, setOpen] = useState(false);
  const [operation, setOperation] = useState<Operation>();
  const [searching, setSearching] = useState(false);
  const [notice, showNotice] = useState<{ text: string; error: boolean }>();
  function setNotice(text: string, error = false) {
    showNotice({ text, error });
  }

  const shares = useShares(revision, pathname, setNotice);
  const shareDialog = usePresence(shares.editing);
  const files = useRef<HTMLInputElement>(null),
    images = useRef<HTMLInputElement>(null),
    folders = useRef<HTMLInputElement>(null);
  const toast = useRef<HTMLDivElement>(null);
  const title =
    mobile && page === "settings"
      ? tr("实例设置", "Settings")
      : mobile && page === "usage"
        ? tr("用量", "Usage")
        : mobile && page === "connect"
          ? tr("接入中心", "Connections")
          : mobile && page === "files"
            ? tr("资产", "Files")
            : mobile && page === "media"
              ? tr("图床", "Media")
              : titleForPath(pathname);
  const clear = () => {
    setOpen(false);
    setSelected(undefined);
  };
  useEffect(() => {
    clear();
    setSearching(!!keyword);
    window.scrollTo(0, 0);
  }, [pathname, search, keyword]);
  useEffect(() => {
    if (!notice) return;
    const el = toast.current;
    el?.showPopover?.();
    const timer = setTimeout(() => showNotice(undefined), 3500);
    return () => {
      clearTimeout(timer);
      el?.hidePopover?.();
    };
  }, [notice]);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open],[role=menu]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setCollapsed((v) => !v);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
        window.scrollTo(0, 0);
        requestAnimationFrame(() => document.getElementById("search")?.focus());
      }
      if (e.key === "Escape") {
        clear();
        setSearching(false);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  const done = (message: string) => {
    setOperation(undefined);
    clear();
    refresh();
    setNotice(message);
  };
  const queue = useRef<Queue>(null);
  const refreshTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  function refreshAfterUpload() {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(refresh, 150);
  }
  function send(sources: Source[]) {
    if (!library.zones) {
      setNotice(
        tr("目录信息尚未就绪，请刷新后重试。", "Folder details are not ready. Refresh and try again."),
        true,
      );
      return;
    }
    if (!sources.length) return;
    queue.current?.add(sources, { prefix, category, maxBytes: library.stats?.max_file_bytes });
  }
  useEffect(() => {
    if (!scope) return;
    function paste(e: ClipboardEvent) {
      if (
        e.defaultPrevented ||
        !e.clipboardData?.files.length ||
        document.querySelector("dialog[open],[role=menu],.batch-bar") ||
        (e.target instanceof Element && e.target.closest("input,textarea,[contenteditable]"))
      )
        return;
      const items = Array.from(e.clipboardData.files);
      if (category === "media" && items.some((file) => !file.type.startsWith("image/"))) return;
      e.preventDefault();
      send(items.map(picked));
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [scope, prefix, library.zones, category, library.stats?.max_file_bytes]);
  function select(input: HTMLInputElement) {
    const sources = Array.from(input.files ?? [], picked);
    input.value = "";
    send(sources);
  }
  const inspector = usePresence(open ? selected : undefined);
  const modal = usePresence(operation);
  const pick = () => (category === "media" ? images : files).current?.click();
  const [hiddenQueue, setHiddenQueue] = useState(false);
  const secondaryOptions: Option[] = [
    { label: tr("上传文件夹", "Upload folder"), icon: FolderUp, action: () => folders.current?.click() },
    {
      label: tr("从 URL 拉取", "Import from URL"),
      icon: Globe,
      action: () => setOperation({ type: "从 URL 拉取" }),
    },
    {
      label: tr("新建文件夹", "New folder"),
      icon: FolderPlus,
      action: () => setOperation({ type: "新建文件夹" }),
    },
  ];
  if (hiddenQueue)
    secondaryOptions.push({
      label: tr("查看上传进度", "Show uploads"),
      icon: Upload,
      action: () => queue.current?.show(),
    });
  const options: Option[] = [
    {
      label: category === "media" ? tr("上传图片", "Upload images") : tr("上传文件", "Upload files"),
      icon: Upload,
      action: pick,
    },
    ...secondaryOptions,
  ];
  function inspect(item: Item) {
    setSelected(item);
    setOpen(true);
  }
  const action: Actions = {
    shares,
    choose: (item) => (item.is_folder ? navigate("/admin" + item.path) : inspect(item)),
    preview: (item) =>
      library.stats?.html_preview_enabled ? "/api/preview?" + new URLSearchParams({ key: item.key }) : "",
    copy: async (item, format) => {
      try {
        await navigator.clipboard.writeText(link(item, format));
        setNotice(tr("已复制", "Copied") + format);
      } catch {
        setNotice(
          tr("无法写入剪贴板，请检查浏览器权限", "Clipboard access denied. Check browser permissions."),
          true,
        );
      }
    },
    manage: (item) => [
      {
        icon: Tags,
        label: tr("编辑标签", "Edit tags"),
        action: () => setOperation({ type: "编辑标签", item }),
      },
      { icon: Pencil, label: tr("重命名", "Rename"), action: () => setOperation({ type: "重命名", item }) },
      { icon: FolderInput, label: tr("移动", "Move"), action: () => setOperation({ type: "移动", item }) },
      {
        icon: Trash2,
        label: tr("移至回收站", "Move to trash"),
        danger: true,
        action: () => setOperation({ type: "删除", item }),
      },
    ],
    menu: (item) => {
      const options: Option[] = [
        { icon: Info, label: tr("查看详情", "Details"), action: () => inspect(item) },
      ];
      if (item.category === "files")
        options.push({ icon: Share2, label: tr("分享", "Share"), action: () => shares.open(item) });
      if (!item.is_folder) {
        if (action.preview(item) && item.category === "files" && /\.html?$/i.test(item.name))
          options.push({
            icon: Eye,
            label: tr("预览", "Preview"),
            action: () => window.open(action.preview(item), "_blank", "noopener,noreferrer"),
          });
        options.push(
          {
            icon: Download,
            label: tr("下载", "Download"),
            action: () => {
              const a = document.createElement("a");
              a.href = item.path;
              a.download = item.name;
              a.click();
            },
          },
          {
            icon: Link2,
            label:
              item.category === "files"
                ? tr("复制私有地址", "Copy private URL")
                : tr("复制直链", "Copy direct URL"),
            action: () => action.copy(item, tr("直链", "URL")),
          },
        );
      }
      options.push(...action.manage(item));
      return options;
    },
  };
  const root = "/admin" + (page ? "/" + page : "");
  const tools = { title, root, relative, options };
  if (
    (!scope && !["trash", "shares", "connect", "usage", "me", "settings"].includes(page)) ||
    (!mobile && page === "me")
  )
    return <Navigate to="/admin" replace />;
  return (
    <div className={"workspace" + (tablet || collapsed ? " collapsed" : "")}>
      {mobile ? (
        <>
          <LargeTitleNav
            pickImages={scope === "media" ? pick : undefined}
            {...tools}
            searching={searching}
            setSearching={setSearching}
          />
          <MobileTabBar />
        </>
      ) : (
        <>
          <Sidebar
            theme={theme}
            stats={library.stats}
            collapsed={tablet || collapsed}
            toggle={() => setCollapsed(!collapsed)}
          />
          <Topbar
            {...tools}
            prefix={
              page === "media"
                ? tr("全部媒体", "All media")
                : page === "files"
                  ? tr("全部文档", "All files")
                  : ""
            }
            grid={grid}
            setGrid={setGrid}
            selected={!!selected}
            open={open}
            toggle={() => setOpen(!open)}
            library={!!scope}
          />
        </>
      )}
      <div className="stage">
        <UploadArea
          enabled={!!scope}
          desktop={!mobile}
          pick={pick}
          submit={send}
          prefix={prefix}
          notify={setNotice}
        >
          <Scene id={pathname + search} pending={library.loading}>
            {scope ? (
              <StoragePage
                key={pathname + search}
                {...library}
                clear={clear}
                more={mobile && scope === "media" ? secondaryOptions : undefined}
                pick={pick}
                action={action}
                active={selected}
                refresh={() => {
                  clear();
                  refresh();
                }}
                grid={grid}
                setGrid={setGrid}
                keyword={keyword}
                scope={scope}
                home={!page}
                searching={searching}
              />
            ) : page === "trash" ? (
              <TrashPage refresh={refresh} notify={setNotice} />
            ) : page === "shares" ? (
              <SharesPage key={search} tools={shares} keyword={keyword} />
            ) : page === "settings" ? (
              <Settings embedded />
            ) : (
              <Account page={page} stats={library.stats} theme={theme} refresh={refresh} />
            )}
          </Scene>
        </UploadArea>
        {inspector.shown && (
          <Inspector
            key={inspector.shown.key}
            leaving={inspector.leaving}
            item={inspector.shown}
            close={clear}
            action={action}
          />
        )}
      </div>
      <input hidden type="file" multiple ref={files} onChange={(e) => select(e.target)} />
      {category === "media" && (
        <input hidden type="file" accept="image/*" multiple ref={images} onChange={(e) => select(e.target)} />
      )}
      <input
        hidden
        type="file"
        multiple
        ref={folders}
        {...{ webkitdirectory: "" }}
        onChange={(e) => select(e.target)}
      />
      {modal.shown && (
        <Operations
          operation={modal.shown}
          mediaPrefix={library.zones?.media}
          leaving={modal.leaving}
          close={() => setOperation(undefined)}
          prefix={prefix}
          done={done}
          importFile={send}
        />
      )}
      {shareDialog.shown && (
        <ShareDialog
          key={shareDialog.shown.key + String(shareDialog.shown.copyOnly)}
          target={shareDialog.shown}
          tools={shares}
          leaving={shareDialog.leaving}
        />
      )}
      <UploadCenter onHidden={setHiddenQueue} ref={queue} notify={setNotice} refresh={refreshAfterUpload} />
      {notice && (
        <div
          popover="manual"
          className="toast glass-pill"
          role={notice.error ? "alert" : "status"}
          ref={toast}
        >
          {notice.error ? <TriangleAlert /> : <CircleCheck />}
          {notice.text}
        </div>
      )}
    </div>
  );
}
