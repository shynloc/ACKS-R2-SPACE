import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus, Scan } from "lucide-react";
import { tr } from "../i18n";
import {
  clamp,
  defaults,
  dragCrop,
  mark,
  moveLayer,
  oriented,
  paint,
  dimensions,
  type Format,
  type Recipe,
  type Point,
  type Mark,
} from "./engine";
export type Tool = "crop" | "adjust" | "watermark" | "annotate" | "export" | "history";
type Props = {
  image: HTMLImageElement;
  recipe: Recipe;
  format: Format;
  tool: Tool;
  brush: Mark["kind"] | "";
  active: number;
  select: (i: number) => void;
  zoom: number;
  scale: (value: number) => void;
  ratio: number;
  compare: boolean;
  set: (r: Recipe, draft?: boolean) => void;
  finish: (before: Recipe) => void;
};
type Gesture = { point: Point; start: Recipe; mode: string; offset: Point };
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const gap = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
const zero = { x: 0, y: 0 };
export function Zoom({ zoom, scale }: { zoom: number; scale: (n: number) => void }) {
  return (
    <div className="studio-zoom">
      <button aria-label={tr("缩小", "Zoom out")} onClick={() => scale(zoom / 1.25)}>
        <Minus />
      </button>
      <button onClick={() => scale(1)} title={tr("适应窗口", "Fit to window")}>
        {Math.round(zoom * 100)}%
      </button>
      <button aria-label={tr("放大", "Zoom in")} onClick={() => scale(zoom * 1.25)}>
        <Plus />
      </button>
      <button aria-label={tr("适应窗口", "Fit to window")} onClick={() => scale(1)}>
        <Scan />
      </button>
    </div>
  );
}
export function Stage({
  image,
  recipe: r,
  format,
  tool,
  brush,
  active,
  select,
  zoom,
  scale,
  ratio,
  compare,
  set,
  finish,
}: Props) {
  const scene = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [bounds, measure] = useState({ width: 1, height: 1 });
  const [pan, position] = useState(zero);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<Gesture | undefined>(undefined);
  const cropping = tool === "crop" && !compare;
  const visible = compare
    ? defaults
    : cropping
      ? { ...r, crop: defaults.crop, width: 0, height: 0, marks: [] }
      : r;
  const dim = dimensions(image, visible);
  const fit = Math.min((bounds.width - 34) / dim.width, (bounds.height - 34) / dim.height);
  const w = Math.max(1, dim.width * fit * zoom),
    h = Math.max(1, dim.height * fit * zoom);
  const offset = {
    x: clamp(pan.x, Math.min(0, (bounds.width - w) / 2), Math.max(0, (w - bounds.width) / 2)),
    y: clamp(pan.y, Math.min(0, (bounds.height - h) / 2), Math.max(0, (h - bounds.height) / 2)),
  };
  const moving = tool === "watermark" || tool === "annotate";
  const selected = moving && !brush && !compare ? r.marks[active] : undefined;
  useEffect(() => {
    const el = scene.current!;
    const obs = new ResizeObserver(() => measure({ width: el.clientWidth, height: el.clientHeight }));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    const el = scene.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      scale(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom, scale]);
  useEffect(() => {
    if (zoom === 1) position(zero);
  }, [zoom]);
  useLayoutEffect(() => {
    const c = canvas.current!,
      factor = Math.min(1, 1800 / Math.max(dim.width, dim.height));
    c.width = Math.max(1, Math.round(dim.width * factor));
    c.height = Math.max(1, Math.round(dim.height * factor));
    const ctx = c.getContext("2d");
    if (ctx) paint(ctx, image, visible, compare ? "image/png" : format);
  }, [image, r, format, tool, compare]);
  function pt(e: { clientX: number; clientY: number }) {
    const b = canvas.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) };
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || pointers.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      if (drag.current) finish(drag.current.start);
      drag.current = undefined;
      return;
    }
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle;
    const mode = handle
      ? handle
      : !target.closest(".studio-sheet") || compare
        ? "pan"
        : brush
          ? "draw"
          : selected && !selected.locked && !selected.hidden
            ? "layer"
            : "pan";
    drag.current = { point: { x: e.clientX, y: e.clientY }, start: r, mode, offset };
    if (mode === "draw" && brush) {
      select(r.marks.length);
      const first = pt(e);
      set({ ...r, marks: [...r.marks, { ...mark(brush, first), points: [first] }] }, true);
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const points = pointers.current;
    if (!points.has(e.pointerId)) return;
    const [a, b] = points.values();
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 2) {
      const [c, d] = points.values(),
        before = center(a, b),
        after = center(c, d);
      scale((zoom * gap(c, d)) / gap(a, b));
      position({ x: offset.x + after.x - before.x, y: offset.y + after.y - before.y });
      return;
    }
    const g = drag.current;
    if (!g) return;
    const dx = e.clientX - g.point.x,
      dy = e.clientY - g.point.y;
    const base = g.start;
    if (g.mode === "pan") {
      position({ x: g.offset.x + dx, y: g.offset.y + dy });
      return;
    }
    if (g.mode === "draw") {
      const last = r.marks.at(-1);
      if (!last || r.marks.length !== base.marks.length + 1) return;
      const points = last.kind === "pen" ? [...(last.points || []), pt(e)] : [pt(e)];
      set({ ...base, marks: [...base.marks, { ...last, points }] }, true);
      return;
    }
    if (g.mode === "layer") {
      const m = base.marks[active];
      if (!m) return;
      const marks = base.marks.slice();
      marks[active] = moveLayer(m, { x: m.x + dx / w, y: m.y + dy / h });
      set({ ...base, marks }, true);
      return;
    }
    set(
      {
        ...base,
        width: 0,
        height: 0,
        crop: dragCrop(base.crop, g.mode, { x: dx / w, y: dy / h }, oriented(image, r.turns), ratio),
      },
      true,
    );
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = drag.current;
    drag.current = undefined;
    if (g && g.mode !== "pan") finish(g.start);
  }
  return (
    <div
      className="studio-stage"
      ref={scene}
      onPointerDown={start}
      onPointerMove={move}
      onLostPointerCapture={end}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div
        className="studio-sheet"
        style={{ width: w, height: h, transform: "translate(" + offset.x + "px," + offset.y + "px)" }}
      >
        <canvas ref={canvas} aria-label={tr("编辑预览", "Edit preview")} />
        {cropping && (
          <div
            className="crop-guide"
            data-handle="move"
            style={{
              left: r.crop.x * 100 + "%",
              top: r.crop.y * 100 + "%",
              width: r.crop.w * 100 + "%",
              height: r.crop.h * 100 + "%",
            }}
          >
            {["nw", "ne", "sw", "se"].map((k) => (
              <span key={k} data-handle={k} />
            ))}
          </div>
        )}
        {selected && !selected.locked && !selected.hidden && (
          <span
            className="layer-anchor"
            style={{ left: selected.x * 100 + "%", top: selected.y * 100 + "%" }}
          />
        )}
      </div>
      {compare && <span className="compare-flag">{tr("原图", "Original")}</span>}
    </div>
  );
}

export function Viewer({
  src,
  name,
  count,
  index,
  step,
}: {
  src: string;
  name: string;
  count: number;
  index: number;
  step: (d: number) => void;
}) {
  const [zoom, setZoom] = useState(1),
    [pan, move] = useState(zero);
  const [failed, fail] = useState(false);
  const fingers = useRef(new Map<number, Point>());
  const wrap = useRef<HTMLDivElement>(null);
  function scale(n: number) {
    setZoom(clamp(n, 1, 8));
    if (n <= 1) move(zero);
  }
  useEffect(() => {
    const el = wrap.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => clamp(z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 1, 8));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <>
      <div
        className="studio-view"
        ref={wrap}
        onDoubleClick={() => scale(zoom === 1 ? 2 : 1)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onLostPointerCapture={(e) => fingers.current.delete(e.pointerId)}
        onPointerMove={(e) => {
          const points = fingers.current,
            prev = points.get(e.pointerId);
          if (!prev) return;
          const [a, b] = points.values();
          points.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (points.size === 2) {
            const [x, y] = points.values();
            scale((zoom * gap(x, y)) / gap(a, b));
          } else if (zoom > 1) move({ x: pan.x + e.clientX - prev.x, y: pan.y + e.clientY - prev.y });
        }}
      >
        {failed ? (
          <p>{tr("图片读取失败，请刷新后重试。", "Image unavailable. Refresh and try again.")}</p>
        ) : (
          <img
            onError={() => fail(true)}
            draggable={false}
            src={src}
            alt={name}
            style={{
              transform:
                "translate(" +
                (zoom > 1 ? pan.x : 0) +
                "px," +
                (zoom > 1 ? pan.y : 0) +
                "px) scale(" +
                zoom +
                ")",
            }}
          />
        )}
      </div>
      {count > 1 && (
        <>
          <button className="studio-prev" aria-label={tr("上一张", "Previous")} onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button className="studio-next" aria-label={tr("下一张", "Next")} onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </>
      )}
      <div className="studio-view-foot">
        <span>
          {index + 1} / {count}
        </span>
        <Zoom zoom={zoom} scale={scale} />
      </div>
    </>
  );
}
