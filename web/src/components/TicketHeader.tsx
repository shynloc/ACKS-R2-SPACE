import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Folder,
  ImagePlus,
  Images,
  Minus,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import {
  MIB,
  TICKET_WIDTH as W,
  TICKET_HEIGHT as H,
  type StorageItem,
  encodeSharePath,
  parentPrefix,
} from "@shared";
import { api, errorText } from "../lib/storage";
import { tr } from "../i18n";
import { scene, photoMark } from "../lib/ticket";
import {
  type Point,
  type Crop,
  home,
  maxZoom,
  transformCrop,
  paintCrop,
  exportCrop,
  decodeImage,
  currentHeader,
} from "../lib/ticketCrop";

type Source = { image: HTMLImageElement; item?: StorageItem };
const accepts = "image/png,image/jpeg,image/webp";
const tooLarge = tr("请使用 16 MiB 以内的图片。", "Choose an image up to 16 MiB.");
const unreadable = tr(
  "无法读取图片，请换一张 PNG、JPEG 或 WebP。",
  "Cannot read the image. Choose another PNG, JPEG or WebP.",
);
const mediaUrl = (item: StorageItem, root: string) =>
  "/media/" + encodeSharePath(item.key.slice(root.length)) + "?v=" + encodeURIComponent(item.etag ?? "");

function CropEditor({
  image,
  crop,
  change,
}: {
  image: HTMLImageElement;
  crop: Crop;
  change: (update: (prev: Crop) => Crop) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  useLayoutEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    paintCrop(ctx, image, crop);
    photoMark(ctx, "HTML");
  }, [image, crop]);
  function point(e: { clientX: number; clientY: number }) {
    const rect = canvas.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width - 0.5) * W,
      y: ((e.clientY - rect.top) / rect.height - 0.5) * H,
    };
  }
  useEffect(() => {
    const el = canvas.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const focus = point(e);
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : e.deltaMode ? 0.04 : 0.002));
      change((prev) => transformCrop(image, prev, prev.zoom * factor, focus));
    }
    // macOS Safari sends gesture events for trackpad pinches. Touch pointers
    // already cover the equivalent two-finger gesture on mobile.
    let lastScale = 1;
    function pinch(e: Event) {
      e.preventDefault();
      if (pointers.current.size >= 2) return;
      const { scale } = e as Event & { scale: number };
      if (e.type === "gesturestart") {
        lastScale = scale;
        return;
      }
      const factor = scale / lastScale;
      lastScale = scale;
      change((prev) => transformCrop(image, prev, prev.zoom * factor));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", pinch, { passive: false });
    el.addEventListener("gesturechange", pinch, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", pinch);
      el.removeEventListener("gesturechange", pinch);
    };
  }, [image, change]);
  function gesture() {
    const [a, b] = pointers.current.values();
    if (!b) return { center: a, distance: 1 };
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.has(e.pointerId)) return;
    const before = gesture();
    pointers.current.set(e.pointerId, point(e));
    const after = gesture();
    change((prev) =>
      transformCrop(image, prev, (prev.zoom * after.distance) / before.distance, before.center, after.center),
    );
  }
  const zoom = (value: number) => change((prev) => transformCrop(image, prev, value));
  const label = tr("缩放", "Zoom");
  return (
    <>
      <p>
        {tr(
          "拖动调整位置，滚动或双指捏合缩放。文件类型会自动叠加。",
          "Drag to position, scroll or pinch to zoom. File type is added automatically.",
        )}
      </p>
      <div className="crop-frame">
        <canvas
          ref={canvas}
          width={W}
          height={H}
          tabIndex={0}
          aria-label={tr("拖动图片或用方向键移动", "Drag the image or use arrow keys to move")}
          onKeyDown={(e) => {
            const offset: Record<string, Point> = {
              ArrowLeft: { x: -10, y: 0 },
              ArrowRight: { x: 10, y: 0 },
              ArrowUp: { x: 0, y: -10 },
              ArrowDown: { x: 0, y: 10 },
            };
            const delta = offset[e.key];
            if (delta) {
              e.preventDefault();
              change((prev) => transformCrop(image, prev, prev.zoom, home, delta));
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || pointers.current.size >= 2) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pointers.current.set(e.pointerId, point(e));
          }}
          onPointerMove={move}
          onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
        />
      </div>
      <div className="crop-scale">
        <button
          type="button"
          className="icon-btn"
          aria-label={tr("缩小", "Zoom out")}
          onClick={() => zoom(crop.zoom - 0.15)}
          disabled={crop.zoom <= 1}
        >
          <Minus />
        </button>
        <input
          type="range"
          aria-label={label}
          min={1}
          max={maxZoom}
          step={0.01}
          value={crop.zoom}
          onChange={(e) => zoom(e.target.valueAsNumber)}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={tr("放大", "Zoom in")}
          onClick={() => zoom(crop.zoom + 0.15)}
          disabled={crop.zoom >= maxZoom}
        >
          <Plus />
        </button>
        <output>{Math.round(crop.zoom * 100)}%</output>
      </div>
    </>
  );
}

function MediaPicker({ root, choose }: { root: string; choose: (item: StorageItem) => void }) {
  const [folder, setFolder] = useState(root);
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ items: StorageItem[]; more: boolean }>();
  const [error, setError] = useState("");
  const limit = 12;
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setPage(undefined);
    const params = new URLSearchParams({
      category: "media",
      prefix: folder,
      limit: String(limit),
      offset: String(offset),
    });
    api<{ items: StorageItem[]; more: boolean }>("browse?" + params, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setPage(res);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [folder, offset]);
  function open(path: string) {
    setFolder(path);
    setOffset(0);
  }
  const images = page?.items.filter(
    (i) => i.is_folder || (i.size <= 16 * MIB && accepts.split(",").includes(i.content_type ?? "")),
  );
  return (
    <>
      <div className="header-album">
        <button
          type="button"
          className="icon-btn"
          disabled={folder === root}
          onClick={() => open(parentPrefix(folder))}
          aria-label={tr("上一级", "Parent folder")}
        >
          <ChevronLeft />
        </button>
        <strong>{folder === root ? tr("全部相册", "Albums") : folder.slice(root.length, -1)}</strong>
        <span>
          {tr("第 ", "Page ")}
          {offset / limit + 1}
          {tr(" 页", "")}
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={!offset}
          aria-label={tr("上一页", "Previous page")}
          onClick={() => setOffset(offset - limit)}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!page?.more}
          aria-label={tr("下一页", "Next page")}
          onClick={() => setOffset(offset + limit)}
        >
          <ChevronRight />
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !images ? (
        <p>{tr("正在读取图床…", "Loading media…")}</p>
      ) : images.length === 0 ? (
        <p>
          {tr(
            "本页没有可用图片。请选择其他相册或从本机上传。",
            "No supported images on this page. Try another album or upload a file.",
          )}
        </p>
      ) : (
        <div className="header-grid">
          {images.map((item) => (
            <button
              type="button"
              key={item.key}
              title={item.name}
              onClick={() => (item.is_folder ? open(item.key) : choose(item))}
            >
              {item.is_folder ? (
                <span>
                  <Folder />
                </span>
              ) : (
                <img alt="" loading="lazy" src={mediaUrl(item, root)} />
              )}
              <span>{item.name}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function TicketHeader({ root, disabled }: { root: string; disabled: boolean }) {
  const preview = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState<HTMLImageElement>();
  const [mode, setMode] = useState<"library" | "crop">();
  const [source, setSource] = useState<Source>();
  const [crop, setCrop] = useState(home);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let ignore = false;
    currentHeader()
      .then((image) => {
        if (!ignore) setCurrent(image);
      })
      .catch(() => {
        if (!ignore)
          setError(tr("读取失败，暂时使用默认头图。", "Unable to load. Using the default header."));
      })
      .finally(() => {
        if (!ignore) setBusy(false);
      });
    return () => {
      ignore = true;
    };
  }, []);
  useLayoutEffect(() => {
    const c = preview.current!.getContext("2d")!;
    c.save();
    c.translate(-44, -184);
    scene(c, "HTML", current);
    c.restore();
  }, [current]);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [mode]);
  function close() {
    setMode(undefined);
    setSource(undefined);
    setError("");
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function select(file: File | StorageItem) {
    void run(async () => {
      if (file.size > 16 * MIB) throw new Error(tooLarge);
      const item = "key" in file ? file : undefined;
      if (/\.hei[cf]$/i.test(file.name) || ("type" in file && /^image\/hei[cf]/.test(file.type)))
        throw new Error(
          tr(
            "暂不支持 HEIC。请在相册中导出为 JPEG 或 PNG 后再选择。",
            "HEIC is not supported. Export as JPEG or PNG from Photos first.",
          ),
        );
      const blob =
        file instanceof File
          ? file
          : await fetch(mediaUrl(file, root), { cache: "no-store" }).then(async (r) => {
              if (!r.ok || r.headers.get("etag") !== '"' + file.etag + '"') throw new Error(unreadable);
              return r.blob();
            });
      if (!accepts.split(",").includes(blob.type.split(";")[0])) throw new Error(unreadable);
      const image = await decodeImage(blob).catch(() => {
        throw new Error(unreadable);
      });
      setCrop(home);
      setSource({ image, item });
      setMode("crop");
    });
  }
  function save(selected?: Source) {
    void run(async () => {
      if (selected) {
        const { image, item } = selected;
        const blob = await exportCrop(image, crop);
        const decoded = await decodeImage(blob);
        const query = item ? "?" + new URLSearchParams({ source: item.key, etag: item.etag ?? "" }) : "";
        await api("ticket-header" + query, { method: "PUT", body: blob });
        setCurrent(decoded);
        setNotice(tr("头图已保存。", "Header saved."));
      } else {
        await api("ticket-header", { method: "DELETE" });
        setCurrent(undefined);
        setNotice(tr("已恢复默认头图。", "Default header restored."));
      }
      close();
    });
  }
  return (
    <fieldset className="site-brand ticket-header" disabled={disabled || busy}>
      <legend>{tr("分享卡头图", "Share card header")}</legend>
      <div className="header-design">
        <canvas
          ref={preview}
          width={W}
          height={H}
          aria-label={tr("当前分享卡头图", "Current share card header")}
        />
        <div>
          <div className="header-options">
            <label className="brand-upload secondary">
              <ImagePlus />
              {tr("上传图片", "Upload")}
              <input
                type="file"
                accept={accepts}
                aria-label={tr("上传头图", "Upload header image")}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) select(file);
                }}
              />
            </label>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setNotice("");
                setError("");
                setMode("library");
              }}
            >
              <Images />
              {tr("从图床选择", "Media library")}
            </button>
          </div>
          <small>
            {tr(
              "PNG、JPEG 或 WebP，最大 16 MiB。确认裁剪后立即更新所有新生成的分享卡。",
              "PNG, JPEG or WebP up to 16 MiB. Confirming the crop updates all newly generated cards.",
            )}
          </small>
          <div className="header-feedback">
            <span role="status">{busy ? tr("处理中…", "Working…") : notice}</span>
            {current && (
              <button type="button" onClick={() => save()}>
                <RotateCcw />
                {tr("恢复默认", "Restore default")}
              </button>
            )}
          </div>
        </div>
      </div>
      {error && !mode && <p role="alert">{error}</p>}
      {mode &&
        createPortal(
          <dialog
            className="glass-sheet header-dialog"
            ref={dialog}
            aria-labelledby="header-title"
            onCancel={(e) => {
              e.preventDefault();
              if (!busy) close();
            }}
          >
            <header>
              <h2 id="header-title">
                {mode === "crop"
                  ? tr("调整分享卡头图", "Crop share card header")
                  : tr("从图床选择", "Choose from Media")}
              </h2>
              <button
                type="button"
                className="icon-btn"
                disabled={busy}
                aria-label={tr("取消", "Cancel")}
                onClick={close}
              >
                <X />
              </button>
            </header>
            <fieldset disabled={busy}>
              {mode === "library" ? (
                <MediaPicker root={root} choose={select} />
              ) : (
                source && (
                  <>
                    <CropEditor image={source.image} crop={crop} change={setCrop} />
                    <footer>
                      <button type="button" className="crop-reset" onClick={() => setCrop(home)}>
                        <RotateCcw />
                        {tr("重置位置", "Reset position")}
                      </button>
                      <button type="button" className="primary" onClick={() => save(source)}>
                        <Check />
                        {busy ? tr("保存中…", "Saving…") : tr("确定", "Confirm")}
                      </button>
                    </footer>
                  </>
                )
              )}
            </fieldset>
            {error && <p role="alert">{error}</p>}
          </dialog>,
          document.body,
        )}
    </fieldset>
  );
}
