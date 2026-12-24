import { type ResumableUpload, objectName, parentPrefix } from "@shared";
import { uiLabel, tr } from "../i18n";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  Share2,
  Pause,
  Play,
  FolderOpen,
  Check,
  ChevronDown,
  CloudUpload,
  File,
  Folder,
  RotateCw,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  cancelUpload,
  destination,
  readSource,
  upload,
  uploadError,
  type Target,
  type Source,
  type Phase,
} from "../lib/upload";
import { api, apiCode, post, sizeLabel } from "../lib/storage";

type Job = {
  id: number;
  source: Source;
  target: Target;
  phase: Phase;
  loaded: number;
  total: number;
  name: string;
  reason?: string;
  session?: ResumableUpload;
};
export type Queue = { show: () => void; add: (sources: Source[], target: Target) => void };
type Props = {
  ref: Ref<Queue>;
  onShare: (item: { key: string; name: string }) => void;
  onTasks: (count: number) => void;
  onHidden: (hidden: boolean) => void;
  notify: (message: string, error?: boolean) => void;
  refresh: () => void;
};
function settled(job: Job) {
  return ["已取消", "完成", "失败"].includes(job.phase);
}
function suspended(job: Job) {
  return ["已暂停", "待选择", "待重连"].includes(job.phase);
}
export function percent(job: Pick<Job, "loaded" | "total" | "phase">) {
  return job.phase === "完成"
    ? 100
    : job.total
      ? Math.min(99, Math.floor((job.loaded / job.total) * 100))
      : 0;
}
export function UploadCenter({ ref, notify, refresh, onHidden, onTasks, onShare }: Props) {
  const [hidden, setHidden] = useState(false);
  function hide(value: boolean) {
    setHidden(value);
    onHidden(value);
  }
  function show() {
    hide(false);
    setCollapsed(false);
  }
  const [jobs, setJobs] = useState<Job[]>([]);
  const unfinished = jobs.filter((job) => !settled(job) || job.phase === "失败").length;
  useEffect(() => onTasks(unfinished), [unfinished, onTasks]);
  useEffect(() => {
    document.documentElement.toggleAttribute(
      "data-uploading",
      jobs.some((job) => !settled(job) && !suspended(job)),
    );
    return () => document.documentElement.removeAttribute("data-uploading");
  }, [jobs]);
  const [collapsed, setCollapsed] = useState(false);
  const seq = useRef(0);
  const running = useRef(false);
  const pending = useRef<{ job: Job; cache: Map<string, Set<string>> }[]>([]);
  const active = useRef<{ id: number; controller: AbortController; resumable: boolean } | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const chooser = useRef<HTMLInputElement>(null);
  const choosing = useRef<number | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const restore = async () => {
      try {
        const { items } = await api<{ items: ResumableUpload[] }>("uploads/resumable", {
          signal: controller.signal,
        });
        if (controller.signal.aborted || !items.length) return;
        const recovered = items.map(
          (session): Job => ({
            id: ++seq.current,
            session,
            source: { path: objectName(session.key) },
            target: { category: session.category, prefix: parentPrefix(session.key) },
            name: objectName(session.key),
            phase: "待选择",
            total: session.total_size,
            loaded: session.received_bytes,
          }),
        );
        setJobs((list) => [
          ...list,
          ...recovered.filter((r) => !list.some((j) => j.session?.upload_id === r.session?.upload_id)),
        ]);
      } catch {
        if (!controller.signal.aborted)
          notify(
            tr(
              "暂时无法恢复上传列表，请联网后刷新。",
              "Cannot load unfinished uploads. Refresh when online.",
            ),
            true,
          );
      }
    };
    const offline = () => {
      setOnline(false);
      if (active.current?.resumable) active.current.controller.abort("offline");
    };
    const connected = () => setOnline(true);
    void restore();
    window.addEventListener("offline", offline);
    window.addEventListener("online", connected);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", connected);
      controller.abort();
      pending.current = [];
      active.current?.controller.abort("detach");
    };
  }, []);

  function update(id: number, patch: Partial<Job>) {
    setJobs((list) => list.map((job) => (job.id === id ? { ...job, ...patch } : job)));
  }
  async function drain() {
    if (running.current) return;
    running.current = true;
    let success = 0;
    let failures = 0;
    try {
      while (pending.current.length && navigator.onLine !== false) {
        const { job, cache } = pending.current.shift()!;
        const { source, target, id } = job;
        let total = job.total;
        const controller = new AbortController();
        let session = job.session;
        active.current = { id, controller, resumable: !!session };
        update(id, { phase: "准备中" });
        try {
          if (source.file && target.maxBytes && source.file.size > target.maxBytes)
            throw new Error(
              tr("超过上限 ", "Over the limit of ") +
                target.maxBytes / 1048576 +
                tr(" MiB，请在实例设置中调整。", " MiB. Adjust it in Settings."),
            );
          const key = session?.key ?? (await destination(source, target, cache, controller.signal));
          update(id, { name: key.slice(target.prefix.length) });
          if (source.url && source.server) {
            update(id, { phase: "拉取中" });
            const result = await post<{ item: { size: number } }>(
              "objects/import",
              { key, url: source.url },
              controller.signal,
            );
            total = result.item.size;
          } else {
            if (source.url) update(id, { phase: "拉取中" });
            const file =
              source.file ??
              (source.url ? await readSource(source, controller.signal, target.maxBytes) : undefined);
            if (file) {
              total = file.size;
              await upload(
                file,
                key,
                controller.signal,
                (phase, loaded) => {
                  if (active.current?.id === id && phase === "合并中") active.current.resumable = false;
                  if (session && phase === "上传中")
                    session = {
                      ...session,
                      received_bytes: loaded,
                      next_index: Math.ceil(loaded / session.chunk_bytes),
                    };
                  update(id, { phase, loaded, total, session });
                },
                source.file
                  ? {
                      category: target.category,
                      previous: session,
                      remember: (entry) => {
                        session = entry;
                        if (active.current?.id === id) active.current.resumable = true;
                        update(id, { session });
                      },
                    }
                  : undefined,
              );
            }
          }
          update(id, {
            phase: "完成",
            total,
            loaded: total,
            session: undefined,
            source: { path: source.path },
          });
          success++;
          refresh();
        } catch (error) {
          const stop = controller.signal.reason;
          const reason = uploadError(error);
          const code = apiCode(error);
          if (stop === "detach") return;
          if (stop === "cancel") {
            await discard({ ...job, session });
          } else if (
            session &&
            !["upload_closed", "upload_expired", "upload_not_found", "already_exists"].includes(code)
          ) {
            const mismatch =
              code === "file_mismatch" ||
              (error instanceof DOMException && error.name === "NotReadableError");
            const waiting = stop === "offline" || !navigator.onLine;
            const choose = mismatch || !source.file;
            update(id, {
              session,
              loaded: session.received_bytes,
              phase: choose ? "待选择" : waiting ? "待重连" : "已暂停",
              reason: stop === "pause" || waiting ? undefined : reason,
              source: choose ? { path: source.path } : source,
            });
            if (!stop) show();
          } else {
            cache.clear();
            if (session && code === "already_exists") {
              try {
                await cancelUpload(session.upload_id);
              } catch {
                update(id, { session, phase: "已暂停", reason });
                continue;
              }
            }
            update(id, { phase: "失败", session: undefined, reason });
            show();
            failures++;
            notify(tr("上传失败 · ", "Upload failed · ") + reason, true);
          }
        } finally {
          active.current = null;
        }
      }
    } finally {
      running.current = false;
      if (success)
        notify(
          `${tr("上传完成 · ", "Uploaded · ")}${success}${tr(" 项", " items")}${failures ? tr("，另有 ", ", plus ") + failures + tr(" 项失败", " failed") : ""}`,
          failures > 0,
        );
    }
  }
  function add(sources: Source[], target: Target) {
    const cache = new Map<string, Set<string>>();
    const batch: Job[] = sources.map((source) => ({
      id: ++seq.current,
      source,
      target,
      name: source.path,
      total: source.file?.size ?? 0,
      loaded: 0,
      phase: "等待中",
    }));
    pending.current.push(...batch.map((job) => ({ job, cache })));
    setJobs((list) => [...list.filter((job) => job.phase !== "完成"), ...batch]);
    show();
    void drain();
  }
  useImperativeHandle(ref, () => ({ add, show }));
  function remove(id: number) {
    setJobs((list) => list.filter((job) => job.id !== id));
  }
  async function discard(job: Job) {
    if (job.session) {
      update(job.id, { phase: "取消中" });
      try {
        await cancelUpload(job.session.upload_id);
      } catch {
        update(job.id, {
          phase: job.source.file ? "已暂停" : "待选择",
          reason: tr("未能取消，请联网后再试。", "Could not cancel. Reconnect and try again."),
        });
        return;
      }
    }
    if (!job.source.file && !job.source.url && job.session) remove(job.id);
    else update(job.id, { phase: "已取消", session: undefined, reason: undefined, loaded: 0 });
  }
  function cancel(job: Job) {
    if (active.current?.id === job.id) active.current.controller.abort("cancel");
    else {
      pending.current = pending.current.filter((item) => item.job.id !== job.id);
      void discard(job);
    }
  }
  function resumeJob(job: Job, file = job.source.file) {
    if (
      !file ||
      !job.session ||
      active.current?.id === job.id ||
      pending.current.some((entry) => entry.job.id === job.id)
    )
      return;
    const restored: Job = {
      ...job,
      phase: "等待中",
      source: { path: job.source.path, file },
      reason: undefined,
    };
    pending.current.push({ job: restored, cache: new Map() });
    update(job.id, restored);
    void drain();
  }
  useEffect(() => {
    if (!online) return;
    for (const job of jobs) if (job.phase === "待重连") resumeJob(job);
    if (pending.current.length) void drain();
  }, [online, jobs]);
  const done = jobs.filter((job) => job.phase === "完成").length;
  const failed = jobs.filter((job) => job.phase === "失败").length;
  const current = jobs.find((job) => !settled(job) && !suspended(job)) ?? jobs.find((job) => suspended(job));
  const title = `${tr("上传队列 · ", "Uploads · ")}${done}/${jobs.length}`;
  if (!jobs.length || hidden) return null;
  if (collapsed)
    return (
      <button
        className="queue-mini glass-pill"
        aria-label={tr("展开上传队列", "Expand uploads")}
        onClick={() => setCollapsed(false)}
      >
        <CloudUpload />
        {title}
        {current && " · " + percent(current) + "%"}
        {failed > 0 && (
          <strong>
            {failed} {tr("项失败", "failed")}
          </strong>
        )}
      </button>
    );
  return (
    <aside className="queue glass-sheet" aria-label={tr("上传队列", "Uploads")}>
      <header>
        <CloudUpload />
        <h2 aria-live="polite">{title}</h2>
        <button
          className="icon-btn"
          aria-label={tr("折叠上传队列", "Collapse uploads")}
          onClick={() => setCollapsed(true)}
        >
          <ChevronDown />
        </button>
        <button
          className="icon-btn"
          aria-label={tr("关闭上传队列", "Close uploads")}
          title={tr("不取消进行中的上传", "Keep active uploads running")}
          onClick={() => {
            if (current) hide(true);
            else setJobs([]);
          }}
        >
          <X />
        </button>
      </header>
      {!online && (
        <p className="queue-offline" role="status">
          {tr("网络已断开，排队任务将在联网后继续。", "Offline. Queued uploads will resume when connected.")}
        </p>
      )}
      <input
        ref={chooser}
        type="file"
        hidden
        aria-label={tr("重新选择原文件", "Reselect original file")}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          const job = jobs.find((j) => j.id === choosing.current);
          e.currentTarget.value = "";
          if (file && job) resumeJob(job, file);
        }}
      />
      <ul>
        {jobs.map((job) => {
          const Icon =
            job.phase === "完成"
              ? Check
              : job.phase === "失败"
                ? TriangleAlert
                : job.name.endsWith("/")
                  ? Folder
                  : File;
          const value = percent(job);
          return (
            <li key={job.id} data-phase={job.phase}>
              <Icon />
              <div className="queue-file">
                <strong title={job.target.prefix + job.name}>{job.name}</strong>
                <div className="queue-numbers">
                  <span>{uiLabel(job.phase)}</span>
                  <span>
                    {job.phase === "拉取中"
                      ? tr("等待来源响应", "Waiting for source")
                      : sizeLabel(job.loaded) + " / " + sizeLabel(job.total)}
                  </span>
                  <b>{value}%</b>
                </div>
                <div
                  className="track"
                  role="progressbar"
                  aria-label={job.name}
                  aria-valuenow={value}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ width: value + "%" }} />
                </div>
                {job.session && suspended(job) && (
                  <div className="resume-details">
                    <small title={job.session.key}>{job.target.prefix}</small>
                    <small>
                      {tr("保留至 ", "Resume by ")}
                      {new Date(job.session.expires_at * 1000).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </small>
                  </div>
                )}
                {job.phase === "完成" && job.target.category === "files" && /\.html?$/i.test(job.name) && (
                  <button
                    type="button"
                    className="retry"
                    onClick={() =>
                      onShare({ key: job.target.prefix + job.name, name: job.name.split("/").pop()! })
                    }
                  >
                    <Share2 />
                    {tr("分享", "Share")}
                  </button>
                )}
                {job.reason && <p role="alert">{job.reason}</p>}
                {job.session && job.phase === "上传中" && (
                  <button
                    className="retry"
                    type="button"
                    onClick={() => {
                      if (active.current?.id === job.id) active.current.controller.abort("pause");
                    }}
                  >
                    <Pause />
                    {tr("暂停", "Pause")}
                  </button>
                )}
                {job.session && job.phase === "已暂停" && (
                  <button type="button" className="retry" disabled={!online} onClick={() => resumeJob(job)}>
                    <Play />
                    {tr("继续上传", "Resume")}
                  </button>
                )}
                {job.session && job.phase === "待选择" && (
                  <button
                    type="button"
                    className="retry"
                    disabled={!online}
                    onClick={() => {
                      choosing.current = job.id;
                      chooser.current?.click();
                    }}
                  >
                    <FolderOpen />
                    {tr("选择原文件续传", "Choose original file")}
                  </button>
                )}
                {job.phase === "待重连" && (
                  <small role="status">{tr("联网后自动继续", "Resumes when online")}</small>
                )}
                {(job.phase === "失败" || job.phase === "已取消") && (
                  <button
                    className="retry"
                    onClick={() => {
                      remove(job.id);
                      add([job.source], job.target);
                    }}
                  >
                    <RotateCw />
                    {tr("重试", "Retry")}
                  </button>
                )}
              </div>
              <button
                className="icon-btn"
                aria-label={
                  (settled(job) ? tr("移除 ", "Remove ") : tr("取消上传 ", "Cancel upload ")) + job.name
                }
                disabled={job.phase === "合并中" || job.phase === "取消中"}
                onClick={() => (settled(job) ? remove(job.id) : cancel(job))}
              >
                <X />
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
