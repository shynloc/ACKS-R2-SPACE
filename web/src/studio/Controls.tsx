import { useRef, type ReactNode } from "react";
import {
  AlignCenter,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Blend,
  BoxSelect,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  ImagePlus,
  Lock,
  LockOpen,
  PenLine,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
  Type,
  Grid2x2,
} from "lucide-react";
import { tr } from "../i18n";
import { useBrand } from "../components/Identity";
import { sizeLabel, dateLabel, errorText } from "../lib/storage";
import { imageBlob, type Revision } from "./io";
import {
  centerCrop,
  cropSize,
  dimensions,
  mark,
  moveLayer,
  oriented,
  resize,
  type Recipe,
  type Mark,
  type Format,
} from "./engine";
import type { Tool } from "./Stage";

type Props = {
  image: HTMLImageElement;
  r: Recipe;
  change: (r: Recipe) => void;
  tool: Tool;
  format: Format;
  batch: boolean;
  active: number;
  select: (n: number) => void;
  brush: Mark["kind"] | "";
  draw: (k: Mark["kind"] | "") => void;
  error: (s: string) => void;
  versions: Revision[];
  restore: (id: string) => void;
  maxSide: number;
  setSide: (n: number) => void;
};
export function Icon({
  title,
  action,
  children,
  disabled,
  pressed,
}: {
  title: string;
  action: () => void;
  children: ReactNode;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onClick={action}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {children}
    </button>
  );
}
function Slider({
  label,
  value,
  on,
  min,
  max,
  suffix = "%",
}: {
  label: string;
  value: number;
  on: (v: number) => void;
  min: number;
  max: number;
  suffix?: string;
}) {
  return (
    <label className="studio-slider">
      <span>
        {label}
        <b>
          {value}
          {suffix}
        </b>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => on(+e.target.value)} />
    </label>
  );
}
const ratios: [string, number][] = [
  [tr("自由", "Free"), 0],
  ["1:1", 1],
  ["4:3", 4 / 3],
  ["3:4", 3 / 4],
  ["3:2", 1.5],
  ["2:3", 2 / 3],
  ["4:5", 0.8],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["5:2", 2.5],
  ["FILE PASS", 992 / 421],
];
const labels = {
  text: tr("文字", "Text"),
  logo: "Logo",
  rect: tr("矩形", "Box"),
  block: tr("遮挡", "Redact"),
  pen: tr("画笔", "Pen"),
  mosaic: tr("马赛克", "Mosaic"),
  blur: tr("模糊", "Blur"),
  arrow: tr("箭头", "Arrow"),
};
const brushes = [
  ["pen", PenLine],
  ["arrow", ArrowUpRight],
  ["rect", BoxSelect],
  ["mosaic", Grid2x2],
  ["blur", Blend],
  ["block", Square],
] as const;
export function Controls({
  image,
  r,
  change,
  tool,
  format,
  batch,
  active,
  select,
  brush,
  draw,
  error,
  versions,
  restore,
  maxSide,
  setSide,
}: Props) {
  const { siteName, siteLogo } = useBrand();
  const logo = useRef<HTMLInputElement>(null);
  const m = r.marks[active],
    s = oriented(image, r.turns),
    dim = dimensions(image, r);
  function patch(p: Partial<Recipe>) {
    change({ ...r, ...p });
  }
  function ratio(v: number) {
    patch({ ratio: v, crop: centerCrop(s, v), width: 0, height: 0 });
  }
  function rotate(dir: number) {
    const turns = (r.turns + dir + 4) % 4;
    const a = r.crop;
    patch({
      turns,
      flipX: r.flipY,
      flipY: r.flipX,
      width: 0,
      height: 0,
      ratio: r.ratio ? 1 / r.ratio : 0,
      crop: { x: dir > 0 ? 1 - a.y - a.h : a.y, y: dir > 0 ? a.x : 1 - a.x - a.w, w: a.h, h: a.w },
    });
  }
  function update(item: Partial<Mark>) {
    patch({ marks: r.marks.map((v, i) => (i === active ? { ...v, ...item } : v)) });
  }
  function add(layer: Mark) {
    if (r.marks.length >= 40) {
      error(tr("最多添加 40 层", "Up to 40 layers"));
      return;
    }
    patch({ marks: [...r.marks, layer] });
    select(r.marks.length);
    draw("");
  }
  function order(d: number) {
    const marks = r.marks.slice();
    marks.splice(active, 1);
    marks.splice(active + d, 0, m);
    patch({ marks });
    select(active + d);
  }
  async function loadLogo(file: Blob) {
    try {
      const logo = await imageBlob(file);
      if (logo.width * logo.height > 4000000)
        throw Error(tr("请将标志图片缩小到 400 万像素以内。", "Use a logo under 4 MP."));
      add({ ...mark("logo", { x: 0.8, y: 0.8 }), logo });
    } catch (e) {
      error(errorText(e));
    }
  }
  if (tool === "crop")
    return (
      <>
        <h3>{tr("裁剪比例", "Aspect ratio")}</h3>
        <div className="studio-ratios">
          {ratios.map(([k, v]) => (
            <button key={k} aria-pressed={Math.abs(v - r.ratio) < 0.00001} onClick={() => ratio(v)}>
              {v === 0 && batch ? tr("原图", "Original") : k}
            </button>
          ))}
        </div>
        <p>
          {batch
            ? tr(
                "批量按各自画面居中裁切，默认保留完整图片。",
                "Each picture is center-cropped separately. Original keeps the entire image.",
              )
            : tr(
                "拖动四角裁剪，拖动选区移动位置。",
                "Drag the corners to crop or drag inside to reposition.",
              )}
        </p>
        <details className="studio-ratio-custom">
          <summary>{tr("自定义比例", "Custom ratio")}</summary>
          <form
            className="studio-row"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              ratio(Number(data.get("rw")) / Number(data.get("rh")));
            }}
          >
            <input
              type="number"
              required
              min="1"
              max="4096"
              name="rw"
              aria-label={tr("比例宽", "Ratio width")}
              defaultValue="16"
            />
            <span>∶</span>
            <input
              type="number"
              required
              min="1"
              max="4096"
              name="rh"
              aria-label={tr("比例高", "Ratio height")}
              defaultValue="9"
            />
            <button>{tr("应用", "Apply")}</button>
          </form>
        </details>
        <h3>{tr("旋转与翻转", "Orientation")}</h3>
        <div className="studio-row">
          <Icon title={tr("逆时针旋转", "Rotate left")} action={() => rotate(-1)}>
            <RotateCcw />
          </Icon>
          <Icon title={tr("顺时针旋转", "Rotate right")} action={() => rotate(1)}>
            <RotateCw />
          </Icon>
          <Icon
            pressed={r.flipX}
            title={tr("水平翻转", "Flip horizontally")}
            action={() => patch({ flipX: !r.flipX })}
          >
            <FlipHorizontal />
          </Icon>
          <Icon
            pressed={r.flipY}
            title={tr("垂直翻转", "Flip vertically")}
            action={() => patch({ flipY: !r.flipY })}
          >
            <FlipVertical />
          </Icon>
        </div>
        <button
          className="studio-reset"
          onClick={() =>
            patch({
              turns: 0,
              flipX: false,
              flipY: false,
              ratio: 0,
              crop: { x: 0, y: 0, w: 1, h: 1 },
              width: 0,
              height: 0,
            })
          }
        >
          {tr("重置构图", "Reset crop")}
        </button>
        <p>
          {tr(
            "标注和水印相对于输出画面定位。建议先完成构图。",
            "Marks stay relative to the output frame. Crop first.",
          )}
        </p>
      </>
    );
  if (tool === "adjust")
    return (
      <>
        <h3>{tr("画面调整", "Adjustments")}</h3>
        <Slider
          label={tr("亮度", "Brightness")}
          value={r.brightness}
          min={0}
          max={200}
          on={(brightness) => patch({ brightness })}
        />
        <Slider
          label={tr("对比度", "Contrast")}
          value={r.contrast}
          min={0}
          max={200}
          on={(contrast) => patch({ contrast })}
        />
        <Slider
          label={tr("饱和度", "Saturation")}
          value={r.saturation}
          min={0}
          max={200}
          on={(saturation) => patch({ saturation })}
        />
        <button
          className="studio-reset"
          onClick={() => patch({ brightness: 100, contrast: 100, saturation: 100 })}
        >
          {tr("重置调整", "Reset adjustments")}
        </button>
      </>
    );
  if (tool === "history")
    return (
      <>
        <h3>{tr("编辑前版本", "Previous versions")}</h3>
        <p>
          {tr(
            "最近 40 个同路径版本。恢复时会备份当前图。在回收站永久删除版本后不可找回。",
            "Last 40 versions at this path. Restoring saves the current image. Purging a revision from Trash is permanent.",
          )}
        </p>
        {versions.length === 0 && <p>{tr("暂时没有版本记录。", "No versions yet.")}</p>}
        {versions.map((v) => (
          <button key={v.id} className="revision-row" onClick={() => restore(v.id)}>
            <span>
              {dateLabel(v.deleted_at)}
              <small>{sizeLabel(v.bytes)}</small>
            </span>
            <RotateCcw />
            {tr("恢复", "Restore")}
          </button>
        ))}
      </>
    );
  if (tool === "export")
    return (
      <>
        <h3>{tr("输出尺寸", "Output size")}</h3>
        {batch ? (
          <label>
            {tr("最长边（像素，0 保持原大小）", "Max side in px · 0 keeps original")}
            <input
              type="number"
              min={0}
              max={8192}
              value={maxSide || ""}
              placeholder="0"
              onChange={(e) => setSide(Math.min(8192, Math.max(0, Math.round(+e.target.value))))}
            />
          </label>
        ) : (
          <>
            <div className="studio-row fields">
              {(["width", "height"] as const).map((k) => (
                <label key={k}>
                  {k === "width" ? tr("宽度", "Width") : tr("高度", "Height")}
                  <input
                    type="number"
                    aria-label={k === "width" ? tr("宽度", "Width") : tr("高度", "Height")}
                    min={1}
                    max={8192}
                    value={r[k] || ""}
                    placeholder={String(dim[k])}
                    onChange={(e) => change(resize(image, r, k, +e.target.value))}
                  />
                </label>
              ))}
              <Icon
                title={tr("锁定比例", "Lock ratio")}
                pressed={r.locked}
                action={() =>
                  change(
                    r.locked
                      ? { ...r, locked: false }
                      : resize(image, { ...r, locked: true }, "width", dim.width),
                  )
                }
              >
                {r.locked ? <Lock /> : <LockOpen />}
              </Icon>
            </div>
            <div className="studio-row">
              {[0.5, 0.75, 1].map((f) => (
                <button
                  key={f}
                  onClick={() =>
                    change(
                      resize(
                        image,
                        { ...r, locked: true },
                        "width",
                        Math.round(cropSize(image, r).width * f),
                      ),
                    )
                  }
                >
                  {100 * f}%
                </button>
              ))}
            </div>
          </>
        )}
        <h3>{tr("导出格式", "Format")}</h3>
        <div className="studio-row">
          {(["", "image/jpeg", "image/png", "image/webp"] as const).map((fmt, i) => (
            <button
              key={fmt}
              aria-pressed={r.format === fmt}
              onClick={() => patch({ format: fmt, target: fmt === "image/png" ? 0 : r.target })}
            >
              {[tr("原格式", "Original"), "JPG", "PNG", "WebP"][i]}
            </button>
          ))}
        </div>
        {format !== "image/png" && (
          <>
            <Slider
              label={tr("编码质量", "Quality")}
              min={1}
              max={100}
              value={r.quality}
              on={(quality) => patch({ quality })}
            />
            <label>
              {tr("目标体积（KiB，可选）", "Target size (KiB, optional)")}
              <input
                type="number"
                min={0}
                step={1}
                placeholder={tr("不限制", "No limit")}
                value={r.target || ""}
                onChange={(e) => patch({ target: Math.max(0, Math.round(+e.target.value)) })}
              />
            </label>
            <div className="studio-row">
              {[0, 200, 500, 1024].map((n) => (
                <button key={n} aria-pressed={n === r.target} onClick={() => patch({ target: n })}>
                  {n || tr("不限", "Off")}
                </button>
              ))}
            </div>
          </>
        )}
        {format === "image/jpeg" && (
          <label className="studio-flex">
            {tr("透明区域底色", "Matte")}
            <input
              type="color"
              value={r.background}
              onChange={(e) => patch({ background: e.target.value })}
            />
          </label>
        )}
        <p>
          {tr(
            "重新编码会去除源 EXIF 和 GPS。PNG 保留透明度。每张最多 1600 万像素，单边 8192 像素。",
            "Re-encoding removes source EXIF and GPS. PNG retains transparency. Up to 16 MP and 8192 px per side.",
          )}
        </p>
      </>
    );
  return (
    <>
      <h3>{tool === "annotate" ? tr("标注工具", "Markup") : tr("添加水印", "Watermark")}</h3>
      {tool === "annotate" ? (
        <>
          <div className="studio-row">
            {brushes.map(([k, IconEl]) => (
              <Icon key={k} title={labels[k]} pressed={k === brush} action={() => draw(brush === k ? "" : k)}>
                <IconEl />
              </Icon>
            ))}
          </div>
          <p>
            {tr(
              "选择工具，在画面上拖动。敏感内容建议用实心遮挡。",
              "Pick a tool and drag. Use solid redaction for sensitive content.",
            )}
          </p>
        </>
      ) : null}
      <div className="studio-row">
        <button
          onClick={() =>
            add({
              ...mark("text"),
              text: tool === "watermark" ? siteName || "ACKS R2 SPACE" : tr("标注", "Note"),
            })
          }
        >
          <Type />
          {tr("文字", "Text")}
        </button>
        {tool === "watermark" && (
          <>
            <button onClick={() => logo.current?.click()}>
              <ImagePlus />
              Logo
            </button>
            {siteLogo && (
              <button onClick={async () => loadLogo(await (await fetch(siteLogo)).blob())}>
                {tr("站点标志", "Brand")}
              </button>
            )}
            <input
              type="file"
              hidden
              ref={logo}
              accept="image/png,image/webp,image/jpeg"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void loadLogo(file);
                e.target.value = "";
              }}
            />
          </>
        )}
      </div>
      {m && !m.locked && (
        <>
          {m.kind === "text" && (
            <>
              <label>
                {tr("文字内容", "Text content")}
                <input
                  type="text"
                  maxLength={180}
                  value={m.text || ""}
                  onChange={(e) => update({ text: e.target.value })}
                />
              </label>
              <div className="studio-row">
                <select
                  aria-label={tr("字体", "Typeface")}
                  value={m.font || "system-ui"}
                  onChange={(e) => update({ font: e.target.value })}
                >
                  <option value="system-ui">{tr("系统字体", "System")}</option>
                  <option value="serif">{tr("衬线", "Serif")}</option>
                  <option value="monospace">{tr("等宽", "Mono")}</option>
                  <option value="cursive">{tr("手写", "Handwriting")}</option>
                </select>
                <button
                  aria-pressed={m.weight !== 400}
                  onClick={() => update({ weight: m.weight === 400 ? 700 : 400 })}
                >
                  {tr("加粗", "Bold")}
                </button>
              </div>
            </>
          )}
          {m.logo && (
            <button aria-pressed={!!m.clearWhite} onClick={() => update({ clearWhite: !m.clearWhite })}>
              {tr("移除白底", "Remove white background")}
            </button>
          )}
          {!m.logo && m.kind !== "mosaic" && m.kind !== "blur" && (
            <label className="studio-flex">
              {tr("颜色", "Color")}
              <input type="color" value={m.color} onChange={(e) => update({ color: e.target.value })} />
            </label>
          )}
          {m.kind !== "block" && (
            <Slider
              label={m.kind === "text" || m.logo ? tr("大小", "Size") : tr("粗细", "Thickness")}
              value={m.size}
              min={1}
              max={m.logo ? 90 : m.kind === "text" ? 35 : 6}
              on={(size) => update({ size })}
            />
          )}
          {(m.kind === "text" || m.logo) && (
            <>
              <Slider
                label={tr("不透明度", "Opacity")}
                value={Math.round(m.opacity * 100)}
                min={1}
                max={100}
                on={(v) => update({ opacity: v / 100 })}
              />
              <Slider
                label={tr("旋转", "Rotation")}
                value={m.angle}
                min={-180}
                max={180}
                suffix="°"
                on={(angle) => update({ angle })}
              />
              <div className="studio-row">
                <button onClick={() => update({ tile: !m.tile })} aria-pressed={!!m.tile}>
                  <Blend />
                  {tr("平铺", "Tile")}
                </button>
                <button onClick={() => update(moveLayer(m, { x: 0.5, y: 0.5 }))}>
                  <AlignCenter />
                  {tr("居中", "Center")}
                </button>
              </div>
              <div className="studio-row">
                {[0.15, 0.85].flatMap((y) =>
                  [0.2, 0.8].map((x) => (
                    <button key={x + "-" + y} onClick={() => update(moveLayer(m, { x, y }))}>
                      {y < 0.5 ? (x < 0.5 ? "↖" : "↗") : x < 0.5 ? "↙" : "↘"}
                    </button>
                  )),
                )}
              </div>
              {m.kind === "text" && (
                <Slider
                  label={tr("字距", "Letter spacing")}
                  min={-10}
                  max={80}
                  value={m.tracking || 0}
                  on={(tracking) => update({ tracking })}
                />
              )}
            </>
          )}
        </>
      )}
      {!!r.marks.length && (
        <>
          <h3>
            {tr("图层", "Layers")} · {r.marks.length}
          </h3>
          {r.marks
            .map((layer, i) => (
              <div key={i} className="studio-row layer-row" data-selected={i === active}>
                <button
                  onClick={() => {
                    draw("");
                    select(i);
                  }}
                >
                  {layer.text || labels[layer.kind]}
                </button>
                <Icon
                  title={tr("显示或隐藏", "Toggle visibility")}
                  action={() => {
                    const marks = r.marks.slice();
                    marks[i] = { ...layer, hidden: !layer.hidden };
                    patch({ marks });
                  }}
                >
                  {layer.hidden ? <EyeOff /> : <Eye />}
                </Icon>
                <Icon
                  title={tr("锁定或解锁", "Toggle lock")}
                  action={() => {
                    const marks = r.marks.slice();
                    marks[i] = { ...layer, locked: !layer.locked };
                    patch({ marks });
                  }}
                >
                  {layer.locked ? <Lock /> : <LockOpen />}
                </Icon>
              </div>
            ))
            .reverse()}
          {m && (
            <div className="studio-row">
              <Icon
                title={tr("上移", "Raise")}
                disabled={m.locked || active === r.marks.length - 1}
                action={() => order(1)}
              >
                <ArrowUp />
              </Icon>
              <Icon title={tr("下移", "Lower")} disabled={m.locked || !active} action={() => order(-1)}>
                <ArrowDown />
              </Icon>
              <Icon
                title={tr("删除图层", "Remove layer")}
                disabled={m.locked}
                action={() => {
                  patch({ marks: r.marks.filter((_, i) => i !== active) });
                  select(-1);
                }}
              >
                <Trash2 />
              </Icon>
            </div>
          )}
        </>
      )}
    </>
  );
}
