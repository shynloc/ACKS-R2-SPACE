import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  CloudUpload,
  Globe,
  SlidersHorizontal,
  Eye,
  Download,
  Clock3,
  Files,
  Images,
  Share2,
  Star,
} from "lucide-react";
import { tr } from "../i18n";
import { api, asset, storageLabel, type Stats, type Zones, type Item } from "../lib/storage";
import { Publication, shortDate } from "../components/Publication";
import type { StorageItem, Share } from "@shared";
import type { Actions } from "./StoragePage";

type Activity = {
  today: string;
  rows: { share_id: string; day: string; views: number; downloads: number; last_event: number }[];
};
function useActivity(refresh: number) {
  const [data, setData] = useState<Activity>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    const load = () =>
      api<Activity>("browse/activity", { signal: c.signal })
        .then((r) => {
          setData(r);
          setFailed(false);
        })
        .catch(() => {
          if (!c.signal.aborted) setFailed(true);
        });
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      clearInterval(timer);
      c.abort();
    };
  }, [refresh]);
  return { data, failed };
}
function Heading({ to, children }: { to: string; children: ReactNode }) {
  return (
    <h2>
      <Link to={to}>
        {children}
        <ChevronRight />
      </Link>
    </h2>
  );
}
function Trends({ activity, full = false }: { activity: ReturnType<typeof useActivity>; full?: boolean }) {
  const [days, setDays] = useState(7);
  const { data, failed } = activity;
  if (!data || failed) return <p>{failed ? tr("暂时无法读取访问数据", "Could not load activity") : "…"}</p>;
  const chart = Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.parse(data.today) - 86400000 * (days - 1 - i)).toISOString().slice(0, 10);
    const rows = data.rows.filter((r) => r.day === day);
    return {
      day,
      views: rows.reduce((a, r) => a + r.views, 0),
      down: rows.reduce((a, r) => a + r.downloads, 0),
    };
  });
  const peak = Math.max(...chart.map((d) => Math.max(d.views, d.down)), 1);
  return (
    <div className="trend">
      <div className="period">
        {full &&
          [7, 30].map((n) => (
            <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>
              {n}
              {tr(" 天", " days")}
            </button>
          ))}
        <span>{full ? "UTC" : tr("最近 7 天 · UTC", "Last 7 days · UTC")}</span>
      </div>
      <div className="stat-pair">
        <span>
          <Eye />
          {tr("访问", "Views")} <strong>{chart.reduce((a, d) => a + d.views, 0)}</strong>
        </span>
        <span>
          <Download />
          {tr("下载", "Downloads")} <strong>{chart.reduce((a, d) => a + d.down, 0)}</strong>
        </span>
      </div>
      <div className="daily">
        {chart.map((d) => (
          <div
            key={d.day}
            title={
              d.day + " · " + d.views + tr(" 次访问 / ", " views / ") + d.down + tr(" 次下载", " downloads")
            }
          >
            <i style={{ height: Math.max(1, (100 * d.views) / peak) + "%" }} />
            <i style={{ height: Math.max(1, (100 * d.down) / peak) + "%" }} />
          </div>
        ))}
      </div>
      <div className="axis">
        {chart.map((d, i) =>
          days === 7 || i % 5 === 0 || i === days - 1 ? (
            <span key={i}>{d.day.slice(5).replace("-", "/")}</span>
          ) : null,
        )}
      </div>
      {!chart.some((d) => d.views + d.down > 0) && (
        <small>{tr("暂无记录，从本次升级后开始统计。", "Tracking starts with this upgrade.")}</small>
      )}
    </div>
  );
}
function Ranking({ action, rows, activity }: { action: Actions; rows: Share[]; activity?: Activity }) {
  return (
    <div className="ranking">
      {rows.map((s) => {
        const event = activity?.rows.find((r) => r.share_id === s.id);
        return (
          <button key={s.id} onClick={() => action.shares.edit(s)}>
            <span>
              {s.name}
              <small>
                {activity
                  ? event
                    ? shortDate(event.last_event)
                    : tr("暂无近期访问", "No recent activity")
                  : shortDate(s.expiresAt!) + " " + tr("到期", "expires")}
              </small>
            </span>
            {activity ? (
              <b>
                <Eye />
                {s.accessCount}
                <Download />
                {s.downloadCount}
              </b>
            ) : (
              <ChevronRight />
            )}
          </button>
        );
      })}
    </div>
  );
}
export function Analytics({ action, revision }: { action: Actions; revision: number }) {
  const activity = useActivity(revision);
  const items = [...action.shares.items].sort(
    (a, b) => b.accessCount - a.accessCount || b.downloadCount - a.downloadCount,
  );
  return (
    <div className="hub analytics">
      <section className="hub-box">
        <h2>{tr("访问趋势", "Traffic")}</h2>
        <Trends activity={activity} full />
        <small>
          {tr(
            "统计现有分享成功读取正文和下载的次数，重复读取会累计。",
            "Successful reads and downloads of existing shares. Repeat reads count.",
          )}
        </small>
      </section>
      <section className="hub-box">
        <h2>{tr("分享排行 · 累计访问与下载", "Lifetime views and downloads")}</h2>
        <Ranking action={action} rows={items} activity={activity.data} />
        {items.length === 0 && <p>{tr("暂无分享", "No shares yet")}</p>}
      </section>
    </div>
  );
}
function recentQuery(q: string, zones: Zones, signal: AbortSignal) {
  return api<{ items: StorageItem[]; total: number }>("browse?deep=1&count=1&pin=0&" + q, { signal }).then(
    (r) => ({ ...r, items: r.items.map((i) => asset(i, zones)) }),
  );
}
function loadHidden(): string[] {
  try {
    const a = JSON.parse(localStorage.getItem("space.home") || "[]");
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
export function Workspace({
  children,
  stats,
  zones,
  action,
  revision,
  tasks,
  showTasks,
}: {
  children: ReactNode;
  stats?: Stats;
  zones?: Zones;
  action: Actions;
  revision: number;
  tasks: number;
  showTasks: () => void;
}) {
  const [pages, setPages] = useState<Item[]>([]),
    [pictures, setPictures] = useState<Item[]>([]);
  const [failed, setFailed] = useState(false),
    [personal, setPersonal] = useState(false);
  const [hidden, setHidden] = useState(loadHidden);
  const activity = useActivity(revision);
  const active = action.shares.items.filter((s) => s.status === "active");
  const soon = active
    .filter((s) => s.expiresAt && s.expiresAt * 1000 < Date.now() + 259200000)
    .sort((a, b) => a.expiresAt! - b.expiresAt!);
  const index = active.map((s) => s.id).join();
  useEffect(() => {
    if (!zones) return;
    const c = new AbortController();
    Promise.all([
      recentQuery("category=files&filter=html&state=active&sort=published&limit=3", zones, c.signal),
      recentQuery("category=media&filter=image&sort=created&limit=7", zones, c.signal),
    ])
      .then(([p, m]) => {
        if (!c.signal.aborted) {
          setPages(p.items);
          setPictures(m.items);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [zones, revision, index]);
  const prefs = [
    ["pages", tr("最近发布", "Published pages")],
    ["photos", tr("最近图片", "New images")],
    ["events", tr("分享动态", "Activity")],
  ];
  const top = [...active].sort((a, b) => b.accessCount - a.accessCount).slice(0, 4);
  return (
    <div className="hub">
      <div className="hub-line">
        <Link to="/admin/files">
          <Files />
          {tr("文档区", "Files")} <b>{stats?.files.count ?? "–"}</b>
        </Link>
        <Link to="/admin/media">
          <Images />
          {tr("媒体", "Media")} <b>{stats?.media.count ?? "–"}</b>
        </Link>
        <Link to="/admin/shares">
          <Share2 />
          {tr("有效分享", "Live shares")} <b>{action.shares.loaded ? active.length : "–"}</b>
        </Link>
        <Link to="/admin/usage">
          {stats ? storageLabel(stats.total.bytes + (stats.trash_bytes || 0)) : "–"} / 10 GB
        </Link>
        <button
          aria-label={tr("自定义工作台", "Customize workspace")}
          aria-expanded={personal}
          onClick={() => setPersonal(!personal)}
        >
          <SlidersHorizontal />
        </button>
      </div>
      {personal && (
        <div className="hub-prefs glass-sheet">
          {prefs.map(([k, l]) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={!hidden.includes(k)}
                onChange={() => {
                  const next = hidden.includes(k) ? hidden.filter((v) => v !== k) : [...hidden, k];
                  setHidden(next);
                  try {
                    localStorage.setItem("space.home", JSON.stringify(next));
                  } catch {}
                }}
              />
              {l}
            </label>
          ))}
        </div>
      )}
      <div className="mobile-shortcuts">
        <Link to="/admin/pages">
          <Globe />
          {tr("网页", "Pages")}
        </Link>
        <Link to="/admin/files">
          <Files />
          {tr("文档", "Docs")}
        </Link>
        <Link to="/admin/favorites">
          <Star />
          {tr("收藏", "Saved")}
        </Link>
        <Link to="/admin/analytics">
          <ChartNoAxesCombined />
          {tr("统计", "Stats")}
        </Link>
      </div>
      {tasks > 0 && (
        <button className="task-link" onClick={showTasks}>
          <CloudUpload />
          {tr("上传队列中有 ", "Uploads needing attention or in progress · ")}
          {tasks}
          {tr(" 项未完成", "")}
          <ChevronRight />
        </button>
      )}
      {failed && (
        <p role="alert">
          {tr("无法读取最近发布或图片，请刷新。", "Could not load recent pages or images. Refresh to retry.")}
        </p>
      )}
      <div className={"hub-layout" + (hidden.includes("events") ? " wide" : "")}>
        <div className="home-feed">
          {!hidden.includes("pages") && (
            <section>
              <Heading to="/admin/pages">{tr("最近发布的网页", "Recently published")}</Heading>
              {pages.length ? (
                <div className="shelf">
                  {pages.map((item) => (
                    <Publication key={item.key + item.etag} item={item} action={action} />
                  ))}
                </div>
              ) : (
                <Link className="hub-empty" to="/admin/pages">
                  <Globe />
                  {tr(
                    "在网页库里选择 HTML 文件，创建第一条分享",
                    "Choose an HTML file in Pages to publish your first link",
                  )}
                  <ArrowUpRight />
                </Link>
              )}
            </section>
          )}
          {!hidden.includes("photos") && (
            <section>
              <Heading to="/admin/media">{tr("最近上传的图片", "Recent images")}</Heading>
              {pictures.length ? (
                <div className="film">
                  {pictures.map((item) => (
                    <button key={item.key} title={item.name} onClick={() => action.details(item)}>
                      <img
                        alt={item.name}
                        loading="lazy"
                        src={item.path + "?v=" + encodeURIComponent(item.etag || "")}
                      />
                    </button>
                  ))}
                </div>
              ) : (
                <Link to="/admin/media" className="hub-empty">
                  <Images />
                  {tr("打开图床，添加公开图片", "Open Media to add public images")}
                  <ArrowUpRight />
                </Link>
              )}
            </section>
          )}
          <section>
            <Heading to="/admin/all">{tr("最近更新", "Recently updated")}</Heading>
            {children}
          </section>
        </div>
        {!hidden.includes("events") && (
          <aside className="hub-side">
            <section className="hub-box">
              <Heading to="/admin/analytics">{tr("分享动态", "Share activity")}</Heading>
              <Trends activity={activity} />
            </section>
            <section className="hub-box">
              <h2>
                <Clock3 />
                {tr("即将到期", "Expiring soon")}
              </h2>
              {soon.length ? (
                <Ranking action={action} rows={soon.slice(0, 3)} />
              ) : (
                <small>{tr("未来 72 小时内没有到期的分享", "No links expire in the next 72 hours")}</small>
              )}
            </section>
            <section className="hub-box">
              <Heading to="/admin/analytics">{tr("热门分享", "Top shares")}</Heading>
              <Ranking action={action} rows={top} activity={activity.data} />
              {!top.length && <small>{tr("暂无分享", "No shares yet")}</small>}
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}
