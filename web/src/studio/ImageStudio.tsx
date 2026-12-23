import { useEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Download,
  Crop,
  SlidersHorizontal,
  Stamp,
  PenTool,
  Undo2,
  Redo2,
  History,
  ArrowRight,
  ImagePlus,
  Images,
  Columns2,
  Archive,
  Copy,
  Save,
  RefreshCcw,
} from "lucide-react";
import { tr } from "../i18n";
import { api, errorText, link, sizeLabel, type Item } from "../lib/storage";
import { availableName } from "../lib/upload";
import {
  batchRecipe,
  defaults,
  dimensions,
  encode,
  layerName,
  limits,
  clamp,
  supported,
  type Mark,
  type Recipe,
  type Format,
} from "./engine";
import { versionURL, loadOriginal, saveCopy, replace, studioURL, type Revision } from "./io";
import { Stage, Zoom, type Tool, Viewer } from "./Stage";
import { Controls, Icon } from "./Controls";
import "./studio.css";

const tabs = [
  ["crop", Crop, tr("裁剪", "Crop")],
  ["adjust", SlidersHorizontal, tr("调整", "Adjust")],
  ["watermark", Stamp, tr("水印", "Mark")],
  ["annotate", PenTool, tr("标注", "Draw")],
  ["history", History, tr("版本", "History")],
  ["export", Download, tr("导出", "Export")],
] as const;
type Result = Awaited<ReturnType<typeof encode>>;
type Props = {
  items: Item[];
  start: number;
  edit: boolean;
  batch: boolean;
  close: () => void;
  refresh: () => void;
};
function download(blob: Blob, name: string) {
  const el = document.createElement("a");
  const src = URL.createObjectURL(blob);
  el.href = src;
  el.download = name;
  el.click();
  setTimeout(() => URL.revokeObjectURL(src), 30000);
}
const undoLabel = tr("撤销上一步", "Undo"),
  redoLabel = tr("重做", "Redo");
export default function ImageStudio({ items, start, edit, batch, close, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, go] = useState(start),
    [editing, open] = useState(edit);
  const [list, update] = useState(items);
  const item = list[index];
  const [image, load] = useState<HTMLImageElement>();
  const [tool, tab] = useState<Tool>(batch ? "export" : "crop");
  const [active, select] = useState(-1);
  const [recipe, set] = useState<Recipe>(defaults),
    [undo, past] = useState<Recipe[]>([]),
    [redo, future] = useState<Recipe[]>([]);
  const [maxSide, setSide] = useState(0);
  const [brush, draw] = useState<Mark["kind"] | "">("");
  const [clean, committed] = useState<Recipe>();
  const [busy, working] = useState(false),
    [progress, status] = useState("");
  const controller = useRef<AbortController | null>(null);
  const [notice, say] = useState(""),
    [problem, error] = useState("");
  const [versions, history] = useState<Revision[]>([]);
  const [zoom, scale] = useState(1),
    [compare, show] = useState(false);
  const [result, preview] = useState<Result>();
  const [saved, store] = useState<Item[]>([]),
    [failed, failures] = useState<Item[]>([]);
  const [encodeError, warn] = useState("");
  const [confirm, ask] = useState<string>();
  const format = (recipe.format || item.content_type) as Format;
  const current = useMemo(
    () => (image && batch ? batchRecipe(recipe, image, recipe.ratio, maxSide) : recipe),
    [image, recipe, batch, maxSide],
  );
  const output = image ? dimensions(image, current) : null;
  const valid = output && limits(output);
  const dirty = recipe !== clean && (recipe !== defaults || !!maxSide);
  function finish(before: Recipe) {
    past((u) => [...u.slice(-29), before]);
    future([]);
    say("");
    error("");
    ask(undefined);
  }
  function change(next: Recipe, draft = false) {
    if (next.marks.length > 40) {
      error(tr("最多 40 个图层。", "Up to 40 layers."));
      return;
    }
    if (!draft) finish(recipe);
    set(next);
  }
  function reset() {
    committed(undefined);
    store([]);
    set(defaults);
    past([]);
    future([]);
    draw("");
    select(-1);
    scale(1);
    show(false);
    ask(undefined);
    error("");
    say("");
    preview(undefined);
  }
  function travel(back: boolean) {
    const next = (back ? undo : redo).at(-1);
    if (!next) return;
    if (back) {
      past(undo.slice(0, -1));
      future([...redo, recipe]);
    } else {
      future(redo.slice(0, -1));
      past([...undo, recipe]);
    }
    set(next);
    select(-1);
    draw("");
    ask(undefined);
    say("");
    error("");
  }
  function step(d: number) {
    go((index + d + list.length) % list.length);
    say("");
    error("");
  }
  function exit() {
    if (busy) return;
    if (confirm) {
      ask(undefined);
      return;
    }
    if (editing && dirty && !window.confirm(tr("放弃尚未保存的编辑？", "Discard unsaved edits?"))) return;
    close();
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      el.close();
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (confirm) return;
      if (!editing) {
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      } else if (
        !busy &&
        !(e.target as Element)?.closest("input,textarea,select") &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "z"
      ) {
        e.preventDefault();
        travel(!e.shiftKey);
      }
    }
    const revert = () => show(false);
    const prevent = (e: BeforeUnloadEvent) => {
      if (busy || dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("blur", revert);
    window.addEventListener("beforeunload", prevent);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("blur", revert);
      window.removeEventListener("beforeunload", prevent);
    };
  });
  useEffect(() => {
    load(undefined);
    history([]);
    if (!editing) return;
    preview(undefined);
    const c = new AbortController();
    loadOriginal(item, c.signal)
      .then((im) => {
        if (!c.signal.aborted) load(im);
      })
      .catch((e) => {
        if (!c.signal.aborted) error(errorText(e));
      });
    if (!batch)
      api<{ items: Revision[] }>(studioURL(item), { signal: c.signal })
        .then((r) => {
          if (!c.signal.aborted) history(r.items);
        })
        .catch((e) => {
          if (!c.signal.aborted) error(errorText(e));
        });
    return () => c.abort();
  }, [editing, item, batch]);
  useEffect(() => {
    preview(undefined);
    warn("");
    if (!image || !editing || !valid || tool !== "export") return;
    const c = new AbortController();
    const timer = setTimeout(() => {
      encode(image, current, format, c.signal)
        .then((r) => {
          if (!c.signal.aborted) preview(r);
        })
        .catch((e) => {
          if (!c.signal.aborted) warn(errorText(e));
        });
    }, 260);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [image, current, format, editing, valid, tool]);
  function toolChange(next: Tool) {
    if (next === tool) return;
    tab(next);
    scale(1);
    draw("");
    show(false);
    error("");
    say("");
    ask(undefined);
    preview(undefined);
  }
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const c = new AbortController();
    controller.current = c;
    working(true);
    error("");
    say("");
    status("");
    ask(undefined);
    try {
      await task(c.signal);
    } catch (e) {
      error(
        c.signal.aborted
          ? tr("已停止，已保存的副本仍保留。", "Stopped. Saved copies retained.")
          : errorText(e),
      );
    } finally {
      if (c.signal.aborted) refresh();
      working(false);
      controller.current = null;
      status("");
    }
  }
  function overwrite(id: string) {
    void run(async () => {
      const { item: next } = await replace(item, id === "replace" ? result!.blob : id);
      update(list.map((v, i) => (i === index ? { ...v, ...next } : v)));
      refresh();
      reset();
      open(false);
      say(tr("直链未变，上一版已保存在回收站。", "Same link. Previous version saved in Trash."));
    });
  }
  function save(zip: boolean, retry = false) {
    const targets = retry ? failed : batch ? list : [item];
    if (!result || result.over || !image) return;
    void run(async (signal) => {
      const cache = new Map<string, Set<string>>();
      const archive: Record<string, Uint8Array> = {},
        names = new Set<string>();
      const copies: Item[] = retry ? [...saved] : [],
        errors: Item[] = [];
      let bytes = 0,
        reason = "";
      failures([]);
      store([...copies]);
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        signal.throwIfAborted();
        const message = i + 1 + " / " + targets.length + " · " + target.name;
        status(message);
        try {
          const im = target.key === item.key ? image! : await loadOriginal(target, signal);
          const type = (recipe.format || target.content_type) as Format;
          const options = batch ? batchRecipe(recipe, im, recipe.ratio, maxSide) : recipe;
          const out = target.key === item.key && result ? result : await encode(im, options, type, signal);
          if (out.over)
            throw Error(tr("无法达到目标体积，请降低尺寸。", "Reduce dimensions to reach the target size."));
          const name = layerName(target.name, type);
          if (zip) {
            if (bytes + out.blob.size > 96 * 1024 * 1024)
              throw Error(tr("ZIP 超过 96 MiB，请减少选择。", "ZIP exceeds 96 MiB. Select fewer files."));
            bytes += out.blob.size;
            const leaf = availableName(name, "", names);
            names.add(leaf);
            archive[leaf] = new Uint8Array(await out.blob.arrayBuffer());
          } else {
            const copy = await saveCopy(target, out.blob, name, cache, signal, (n) =>
              status(message + " · " + Math.round((n / out.blob.size) * 100) + "%"),
            );
            copies.push(copy);
            store([...copies]);
          }
        } catch (e) {
          if (signal.aborted) throw e;
          errors.push(target);
          reason = target.name + " · " + errorText(e);
        }
        await new Promise((ok) => setTimeout(ok, 0));
      }
      signal.throwIfAborted();
      if (zip && Object.keys(archive).length) {
        const { zipSync } = await import("fflate");
        download(
          new Blob([zipSync(archive, { level: 0 }).slice().buffer], { type: "application/zip" }),
          "SPACE-images.zip",
        );
      }
      if (!zip) {
        failures(errors);
        if (copies.length) refresh();
      }
      if (errors.length) error(errors.length + tr(" 项失败 · ", " failed · ") + reason);
      const count = targets.length - errors.length;
      if (count && !errors.length) committed(recipe);
      if (count)
        say(zip ? count + tr(" 张已导出", " exported") : count + tr(" 张副本已保存", " copies saved"));
    });
  }
  const canSave = !!result && !result.over && !busy && !!image && !!valid;
  return createPortal(
    <dialog
      className={"image-studio" + (editing ? " editing" : "")}
      ref={dialog}
      aria-label={tr("图片工作室", "Image Studio")}
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
    >
      <header inert={!!confirm}>
        <Icon title={tr("关闭", "Close")} disabled={busy} action={exit}>
          <X />
        </Icon>
        <div className="studio-name">
          <strong title={item.name}>
            {batch ? tr("批量处理", "Batch edit") + " · " + list.length : item.name}
          </strong>
          <small>
            {image ? image.width + " × " + image.height + " · " : ""}
            {sizeLabel(item.size)}
          </small>
        </div>
        {editing ? (
          <>
            <Icon title={undoLabel} disabled={!undo.length || busy} action={() => travel(true)}>
              <Undo2 />
            </Icon>
            <Icon title={redoLabel} disabled={!redo.length || busy} action={() => travel(false)}>
              <Redo2 />
            </Icon>
            <button
              className="studio-compare"
              aria-label={tr("按住对比原图", "Hold to compare")}
              disabled={busy}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                show(true);
              }}
              onLostPointerCapture={() => show(false)}
              onKeyDown={(e) => {
                if (e.key === " ") show(true);
              }}
              onKeyUp={() => show(false)}
              title={tr("按住查看原图", "Hold for original")}
            >
              <Columns2 />
              <span>{tr("对比", "Compare")}</span>
            </button>
            <button
              className="studio-accent"
              disabled={busy}
              onClick={() => {
                if (tool !== "export") toolChange("export");
                else dialog.current?.querySelector(".studio-size")?.scrollIntoView({ block: "center" });
              }}
            >
              {tr("导出", "Export")}
              <ArrowRight />
            </button>
          </>
        ) : (
          <>
            <Icon
              title={tr("复制直链", "Copy link")}
              action={() => {
                navigator.clipboard.writeText(link(item, "URL")).then(
                  () => say(tr("已复制", "Copied")),
                  () => error(tr("复制失败", "Copy failed")),
                );
              }}
            >
              <Copy />
            </Icon>
            <button
              className="studio-accent"
              disabled={!supported(item.content_type)}
              onClick={() => {
                reset();
                tab("crop");
                open(true);
              }}
            >
              <Crop />
              {tr("编辑", "Edit")}
            </button>
          </>
        )}
      </header>
      {!editing ? (
        <Viewer
          key={item.key}
          src={versionURL(item)}
          name={item.name}
          count={list.length}
          index={index}
          step={step}
        />
      ) : (
        <>
          <section className="studio-main" inert={busy || !!confirm}>
            <div className="studio-work">
              {image ? (
                <Stage
                  image={image}
                  recipe={current}
                  format={format}
                  tool={batch && tool === "crop" ? "adjust" : tool}
                  brush={brush}
                  active={active}
                  select={select}
                  zoom={zoom}
                  scale={(n) => scale(clamp(n, 1, 6))}
                  ratio={recipe.ratio}
                  compare={compare}
                  set={change}
                  finish={finish}
                />
              ) : (
                <p role="status">{problem || tr("正在读取原图…", "Loading original…")}</p>
              )}
              <div className="studio-readout">
                <span>{output && output.width + " × " + output.height + " px"}</span>
                <Zoom zoom={zoom} scale={(n) => scale(clamp(n, 1, 6))} />
                {batch && (
                  <select
                    aria-label={tr("批量预览", "Batch preview")}
                    value={index}
                    onChange={(e) => {
                      go(+e.target.value);
                      error("");
                    }}
                  >
                    {list.map((v, i) => (
                      <option value={i} key={v.key}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            <aside>
              <nav>
                {tabs
                  .filter(([k]) => !batch || !["history", "annotate"].includes(k))
                  .map(([k, I, l]) => (
                    <button key={k} aria-pressed={tool === k} onClick={() => toolChange(k)}>
                      <I />
                      {l}
                    </button>
                  ))}
              </nav>
              <section className="studio-properties" key={tool}>
                {image && (
                  <Controls
                    image={image}
                    r={recipe}
                    change={change}
                    tool={tool}
                    format={format}
                    batch={batch}
                    active={active}
                    select={select}
                    brush={brush}
                    draw={draw}
                    error={error}
                    versions={versions}
                    restore={ask}
                    maxSide={maxSide}
                    setSide={(n) => {
                      committed(undefined);
                      setSide(n);
                    }}
                  />
                )}
                {tool === "export" && image && (
                  <>
                    <div className="studio-size">
                      {!valid
                        ? tr(
                            "请将尺寸降至 8192 px、1600 万像素以内。",
                            "Reduce dimensions to 8192 px and 16 MP.",
                          )
                        : encodeError ||
                          (!result
                            ? tr("正在计算体积…", "Encoding…")
                            : (batch ? tr("当前图 · ", "Preview · ") : "") +
                              sizeLabel(item.size) +
                              " → " +
                              sizeLabel(result.blob.size) +
                              (format !== "image/png" ? " · Q" + result.quality : ""))}
                      {result?.over && (
                        <strong>
                          {tr("无法达到目标体积，请减小尺寸。", "Reduce dimensions to meet the target size.")}
                        </strong>
                      )}
                    </div>
                    {!batch && (
                      <button
                        className="studio-save"
                        disabled={
                          !canSave || format !== item.content_type || result!.blob.size > 20 * 1024 * 1024
                        }
                        onClick={() => ask("replace")}
                      >
                        <Save />
                        {tr("替换原图 · 保留直链", "Replace original · keep URL")}
                      </button>
                    )}
                    {!batch && result && result.blob.size > 20 * 1024 * 1024 && (
                      <p>
                        {tr(
                          "替换上限为 20 MiB，请压缩或保存副本。",
                          "Replacement limit is 20 MiB. Compress or save a copy.",
                        )}
                      </p>
                    )}
                    {!batch && format !== item.content_type && (
                      <p>{tr("格式改变后请保存副本。", "Save a copy when converting formats.")}</p>
                    )}
                    {batch && (
                      <p>
                        {tr(
                          "所有选中图片应用同一套设置，按顺序处理。只生成副本，不替换原图。",
                          "One template, processed sequentially. Originals stay unchanged.",
                        )}
                      </p>
                    )}
                  </>
                )}
                {!!saved.length && (
                  <div className="studio-saved">
                    {saved.map((v) => (
                      <a key={v.key} href={v.path} target="_blank" rel="noreferrer">
                        {v.name}
                      </a>
                    ))}
                    <button
                      onClick={() =>
                        navigator.clipboard.writeText(saved.map((v) => link(v, "Markdown")).join("\n")).then(
                          () => say(tr("Markdown 已复制", "Markdown copied")),
                          () => error(tr("复制失败", "Copy failed")),
                        )
                      }
                    >
                      <Copy />
                      {tr("复制 Markdown", "Copy Markdown")}
                    </button>
                  </div>
                )}
              </section>
              {tool === "export" && (
                <footer>
                  <button
                    disabled={!canSave}
                    onClick={() =>
                      batch ? save(true) : download(result!.blob, layerName(item.name, format))
                    }
                  >
                    {batch ? <Archive /> : <Download />}
                    {batch ? "ZIP" : tr("下载", "Download")}
                  </button>
                  <button className="studio-accent" disabled={!canSave} onClick={() => save(false)}>
                    {batch ? <Images /> : <ImagePlus />}
                    {batch ? tr("批量保存副本", "Save copies") : tr("保存副本", "Save copy")}
                  </button>
                </footer>
              )}
            </aside>
          </section>
        </>
      )}
      {confirm && (
        <div className="studio-confirm" role="alertdialog" aria-modal="true">
          <div>
            <h3>
              {confirm === "replace"
                ? tr("确认替换原图？", "Replace the original?")
                : tr("恢复这个版本？", "Restore this version?")}
            </h3>
            <p>
              {tr(
                "图片将继续公开，直链不变，已缓存的旧图可能保留 5 分钟。当前版本会在回收站占用空间。",
                "The public URL stays unchanged. Older copies may be cached for five minutes. Trash retains the current version and uses storage.",
              )}
            </p>
            <p>
              {tr(
                "若原图用于分享卡头图，替换后请重新选图。",
                "Reselect this image if used as the share card header.",
              )}
            </p>
            <div className="studio-row">
              <button onClick={() => ask(undefined)}>{tr("取消", "Cancel")}</button>
              <button className="studio-accent" onClick={() => overwrite(confirm)}>
                {tr("确认", "Confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
      {(busy || problem || notice) && (
        <div className="studio-message" role={problem ? "alert" : "status"}>
          {problem || progress || notice || tr("正在处理…", "Working…")}
          {busy && !confirm && progress && (
            <button onClick={() => controller.current?.abort()}>{tr("停止", "Stop")}</button>
          )}
          {!busy && failed.length > 0 && (
            <button onClick={() => save(false, true)}>
              <RefreshCcw />
              {tr("重试失败项", "Retry failed")}
            </button>
          )}
          {!busy && (
            <button
              aria-label={tr("关闭消息", "Dismiss")}
              onClick={() => {
                say("");
                error("");
                failures([]);
              }}
            >
              <X />
            </button>
          )}
        </div>
      )}
    </dialog>,
    document.body,
  );
}
