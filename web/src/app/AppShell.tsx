import { tr } from "../i18n";
import { studioImage } from "../studio/io";
import { supported } from "../studio/engine";
import { Crop, Maximize2, Share2, Bot, ExternalLink, Star, Copy } from "lucide-react";
import { useShares } from "../hooks/useShares";
import { ShareDialog } from "../components/ShareDialog";
import { TrashPage } from "../pages/TrashPage";
import { SharesPage } from "../pages/SharesPage";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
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

import { post, errorText, copyLinks, link, type Item } from "../lib/storage";
import type { Option } from "../components/glass/Controls";

const Workspace = lazy(() => import("../pages/Workspace").then((m) => ({ default: m.Workspace })));
const Analytics = lazy(() => import("../pages/Workspace").then((m) => ({ default: m.Analytics })));

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
const ImageStudio = lazy(() => import("../studio/ImageStudio"));
export function AppShell() {
  const [studio, showStudio] = useState<{ items: Item[]; start: number; edit: boolean; batch: boolean }>();
  const mobile = useMediaQuery("(max-width:767px)");
  const tablet = useMediaQuery("(min-width:768px) and (max-width:1023px)");
  const theme = useTheme();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const keyword = params.get("keyword")?.trim() || "";
  const [page, ...path] = pathname.slice(7).split("/");
  const scope =
    page === "pages"
      ? "files"
      : page === "favorites"
        ? "all"
        : page === "files" || page === "media"
          ? page
          : page === "all" || !page
            ? "all"
            : null;
  const category = scope === "media" ? "media" : "files";
  const relative = scope && scope !== "all" && path.length ? path.filter(Boolean).map(decode).join("/") : "";
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const library = useLibrary(scope, relative ? relative + "/" : "", keyword, revision, page);
  const prefix = (library.zones?.[category] || category + "/") + (relative ? relative + "/" : "");
  const [collapsed, setCollapsed] = useState(false);
  const [tasks, setTasks] = useState(0);
  const [views, setViews] = useState<Record<string, boolean>>(() => {
    try {
      return { media: true, pages: true, ...JSON.parse(localStorage.getItem("space.views") || "{}") };
    } catch {
      return { media: true, pages: true };
    }
  });
  const grid = views[page] ?? false;
  const setGrid = (grid: boolean) => {
    const next = { ...views, [page]: grid };
    setViews(next);
    try {
      localStorage.setItem("space.views", JSON.stringify(next));
    } catch {}
  };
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
            ? tr("文档", "Documents")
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
      label:
        category === "media"
          ? tr("上传图片 · 公开", "Images · Public")
          : tr("上传文件 · 私有", "Files · Private"),
      icon: Upload,
      action: pick,
    },
    ...(!page || page === "all"
      ? [
          {
            icon: Globe,
            label: tr("前往公开图床", "Open public Media"),
            action: () => navigate("/admin/media"),
          },
        ]
      : []),
    ...secondaryOptions,
  ];
  function inspect(item: Item) {
    setSelected(item);
    setOpen(true);
  }
  function editImage(item: Item, edit = true) {
    clear();
    const images = library.items.filter(studioImage);
    const start = images.findIndex((i) => i.key === item.key);
    showStudio({ items: start < 0 ? [item] : images, start: Math.max(0, start), edit, batch: false });
  }
  function quick(item: Item) {
    if (studioImage(item)) {
      editImage(item, false);
      return;
    }
    if (item.is_folder) {
      navigate("/admin" + item.path);
      return;
    }
    if (item.category === "files" && /\.html?$/i.test(item.name)) {
      const share = shares.byKey.get(item.key);
      const released = shares.published.get(item.key);
      const url =
        released?.renderMode === "interactive"
          ? released.url
          : share?.status === "active"
            ? share.url
            : action.preview(item);
      if (url) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
    }
    if (item.category === "files" && /\.(pdf|txt|md)$/i.test(item.name)) {
      const link = shares.byKey.get(item.key);
      if (link?.status === "active") {
        window.open(link.url, "_blank", "noopener,noreferrer");
        return;
      }
    }
    inspect(item);
  }
  async function star(item: Item) {
    try {
      await post("browse/star", { key: item.key, starred: !item.starred });
      setSelected((prev) => (prev?.key === item.key ? { ...prev, starred: Number(!item.starred) } : prev));
      refresh();
      setNotice(
        item.starred ? tr("已取消收藏", "Removed from favorites") : tr("已添加到收藏", "Added to favorites"),
      );
    } catch (e) {
      setNotice(errorText(e), true);
    }
  }
  const action: Actions = {
    editImage,
    batchImages: (items) => {
      clear();
      showStudio({ items, start: 0, batch: true, edit: true });
    },
    quick,
    star,
    details: inspect,

    shares,
    choose: (item) => {
      if (mobile) {
        if (item.is_folder) navigate("/admin" + item.path);
        else inspect(item);
      } else {
        setSelected(item);
      }
    },
    preview: (item) =>
      library.stats?.html_preview_enabled ? "/api/preview?" + new URLSearchParams({ key: item.key }) : "",
    copy: async (item, format) => {
      try {
        await copyLinks([link(item, format)]);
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
      if (studioImage(item)) {
        options.unshift({
          icon: Maximize2,
          label: tr("查看大图", "Full screen"),
          action: () => editImage(item, false),
        });
        if (supported(item.content_type))
          options.splice(1, 0, {
            icon: Crop,
            label: tr("编辑图片", "Edit image"),
            action: () => editImage(item),
          });
      }
      const live = shares.byKey.get(item.key);
      const release = shares.published.get(item.key);
      if (release)
        options.push({
          icon: Link2,
          label:
            release.renderMode === "interactive"
              ? tr("复制交互链接", "Copy interactive link")
              : tr("复制下载链接", "Copy download link"),
          action: () =>
            void navigator.clipboard
              .writeText(release.url)
              .then(() => shares.notify(tr("链接已复制", "Link copied")))
              .catch(() => shares.open(item)),
        });
      if (live?.status === "active") {
        options.push(
          {
            icon: ExternalLink,
            label: tr("以访客身份查看", "View as visitor"),
            action: () => {
              window.open(
                release?.renderMode === "interactive" ? release.url : live.url,
                "_blank",
                "noopener,noreferrer",
              );
            },
          },
          {
            icon: Link2,
            label: /\.html?$/i.test(item.name)
              ? tr("复制静态链接", "Copy reading link")
              : tr("复制分享链接", "Copy share link"),
            action: () => void shares.copy(live),
          },
        );
        if (live.pageUrl && live.allowDownload)
          options.push({
            icon: Bot,
            label: tr("复制给 Agent", "Copy for Agent"),
            action: () => void shares.copyAgent(live),
          });
      }
      options.push({
        icon: Star,
        label: item.starred ? tr("取消收藏", "Unstar") : tr("收藏", "Star"),
        action: () => void star(item),
      });
      if (item.category === "files")
        options.push({ icon: Share2, label: tr("分享", "Share"), action: () => shares.open(item) });
      if (!item.is_folder && item.category === "media") {
        for (const format of ["Markdown", "HTML"])
          options.push({
            icon: Copy,
            label: tr("复制 ", "Copy ") + format,
            action: () => action.copy(item, format),
          });
      }
      if (!item.is_folder) {
        if (action.preview(item) && item.category === "files" && /\.html?$/i.test(item.name))
          options.push({
            icon: Eye,
            label: tr("管理员预览", "Admin preview"),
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
    (!scope && !["analytics", "trash", "shares", "connect", "usage", "me", "settings"].includes(page)) ||
    (!mobile && page === "me")
  )
    return <Navigate to="/admin" replace />;
  const surface = scope && (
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
  );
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
                : page === "files" && relative
                  ? tr("根目录", "Root")
                  : ""
            }
            grid={grid}
            setGrid={setGrid}
            selected={!!selected}
            open={open}
            toggle={() => setOpen(!open)}
            library={!!scope && !!page}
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
          <Suspense fallback={<p role="status">{tr("正在读取…", "Loading…")}</p>}>
            <Scene id={pathname + search} pending={library.loading}>
              {scope ? (
                !page ? (
                  <Workspace
                    action={action}
                    revision={revision}
                    zones={library.zones}
                    stats={library.stats}
                    tasks={tasks}
                    showTasks={() => queue.current?.show()}
                  >
                    {surface}
                  </Workspace>
                ) : (
                  surface
                )
              ) : page === "analytics" ? (
                <Analytics action={action} revision={revision} />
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
          </Suspense>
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
      {studio && (
        <Suspense
          fallback={
            <div role="status" className="toast glass-pill">
              {tr("正在加载工作室…", "Loading studio…")}
            </div>
          }
        >
          <ImageStudio {...studio} close={() => showStudio(undefined)} refresh={refresh} />
        </Suspense>
      )}
      <UploadCenter
        onShare={shares.open}
        onTasks={setTasks}
        onHidden={setHiddenQueue}
        ref={queue}
        notify={setNotice}
        refresh={refreshAfterUpload}
      />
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
