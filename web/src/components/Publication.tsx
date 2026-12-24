import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  Copy,
  Eye,
  Globe,
  LockKeyhole,
  Link2,
  Link2Off,
  Share2,
  Star,
  Clock3,
  FolderOpen,
} from "lucide-react";
import { tr, language } from "../i18n";
import { api, dateLabel, type Item } from "../lib/storage";
import type { Actions } from "../pages/StoragePage";
import type { Share } from "@shared";

export function shortDate(time: number) {
  const d = new Date(time * 1000),
    n = new Date();
  const same = d.toDateString() === n.toDateString();
  const clock = d.toLocaleTimeString(language === "zh" ? "zh-CN" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (same) return tr("今天 ", "Today ") + clock;
  n.setDate(n.getDate() - 1);
  if (n.toDateString() === d.toDateString()) return tr("昨天 ", "Yesterday ") + clock;
  return d.toLocaleDateString(language === "zh" ? "zh-CN" : "en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}
export function shareState(share?: Share) {
  if (!share) return { label: tr("私有", "Private"), icon: LockKeyhole, state: "private" };
  if (share.status === "expired") return { label: tr("已过期", "Expired"), icon: Clock3, state: "expired" };
  if (share.status === "revoked") return { label: tr("已撤销", "Revoked"), icon: Link2Off, state: "revoked" };
  const soon = share.expiresAt && share.expiresAt * 1000 < Date.now() + 259200000;
  return {
    label: soon
      ? tr("即将到期", "Expiring")
      : share.requiresPassword
        ? tr("提取码", "Protected")
        : tr("已分享", "Shared"),
    icon: share.requiresPassword ? LockKeyhole : soon ? Clock3 : Link2,
    state: soon ? "soon" : "live",
  };
}
export function Access({ item, action }: { item: Item; action: Actions }) {
  if (item.category === "media")
    return (
      <span className="access" data-status="media">
        {item.is_folder ? <FolderOpen /> : <Globe />}
        {item.is_folder ? tr("媒体相册", "Album") : tr("公开直链", "Public URL")}
      </span>
    );
  const { shares } = action,
    share = shares.byKey.get(item.key);
  const release = /\.html?$/i.test(item.name) ? shares.published.get(item.key) : undefined;
  const {
    label,
    state,
    icon: Icon,
  } = release
    ? {
        label:
          release.renderMode === "interactive" ? tr("交互网页", "Interactive") : tr("直接下载", "Download"),
        state: "live",
        icon: release.requiresPassword ? LockKeyhole : Globe,
      }
    : shareState(share);
  const visible = release ?? share;
  if (shares.error || !shares.loaded)
    return <span className="access">{shares.error ? tr("状态未知", "Unknown") : "…"}</span>;
  return (
    <button
      className="share-status access"
      data-status={state}
      aria-label={item.name + " " + label}
      title={
        (visible?.requiresPassword ? tr("提取码保护 · ", "Protected · ") : "") +
        (visible?.expiresAt ? dateLabel(visible.expiresAt) : label)
      }
      onClick={() => shares.open(item)}
    >
      <Icon />
      {label}
    </button>
  );
}
export function StarButton({ item, action }: { item: Item; action: Actions }) {
  const label = item.starred ? tr("取消收藏", "Unstar") : tr("收藏", "Star");
  return (
    <button
      type="button"
      className="mini-action star-action"
      title={label}
      aria-label={label + " " + item.name}
      aria-pressed={!!item.starred}
      onClick={() => action.star(item)}
    >
      <Star fill={item.starred ? "currentColor" : "none"} />
    </button>
  );
}
export function QuickCopy({ item, action }: { item: Item; action: Actions }) {
  const share = action.shares.byKey.get(item.key);
  const live = share?.status === "active" && !/\.html?$/i.test(item.name);
  const label =
    item.category === "media"
      ? tr("复制直链", "Copy direct URL")
      : live
        ? tr("复制分享链接", "Copy share link")
        : tr("分享", "Share");
  if (item.category === "media" && item.is_folder) return null;
  return (
    <button
      type="button"
      className="mini-action"
      title={label}
      aria-label={item.name + " " + label}
      onClick={() =>
        item.category === "media"
          ? action.copy(item, tr("直链", "URL"))
          : live
            ? void action.shares.copy(share)
            : action.shares.open(item)
      }
    >
      {item.category === "media" || live ? <Copy /> : <Share2 />}
    </button>
  );
}

type Cover = { title: string; layout: string; hasText: boolean | null };
// Keep only bounded sanitized layouts in memory. Never persist private markup on disk.
const cards = new Map<string, Promise<Cover>>();
function loadCover(item: Item) {
  const params = new URLSearchParams({ key: item.key, etag: item.etag || "" }).toString();
  if (!cards.has(params)) {
    if (cards.size >= 24) cards.delete(cards.keys().next().value!);
    cards.set(
      params,
      api<Cover>("browse/cover?" + params).catch((e) => {
        cards.delete(params);
        throw e;
      }),
    );
  }
  return cards.get(params)!;
}
export function Publication({
  item,
  action,
  menu,
  selected,
  selecting,
  onSelect,
}: {
  item: Item;
  action: Actions;
  menu?: ReactNode;
  selected?: boolean;
  selecting?: boolean;
  onSelect?: (event: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [cover, setCover] = useState<Cover>();
  const [scale, setScale] = useState(0);
  const [failed, setFailed] = useState(false);
  const share = action.shares.byKey.get(item.key);
  const live = share?.status === "active" ? share : undefined;
  useEffect(() => {
    const el = ref.current!;
    let ignore = false;
    const size = new ResizeObserver(() => setScale(el.clientWidth / 1080));
    size.observe(el);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        loadCover(item)
          .then((value) => {
            if (!ignore) setCover(value);
          })
          .catch(() => {
            if (!ignore) setFailed(true);
          });
      },
      { rootMargin: "150px" },
    );
    observer.observe(el);
    return () => {
      ignore = true;
      size.disconnect();
      observer.disconnect();
    };
  }, [item.key, item.etag]);
  const title = cover?.title || item.name.replace(/\.html?$/i, "");
  const release = action.shares.published.get(item.key);
  const interactive = release?.renderMode === "interactive" ? release : undefined;
  const link = interactive?.url ?? live?.pageUrl;
  const agent = !interactive && link && live?.allowDownload && !live.requiresPassword;
  const [checked, setChecked] = useState<boolean>();
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    setChecked(undefined);
  }, [live?.updatedAt, link]);
  async function verify() {
    setChecking(true);
    try {
      const res = await fetch(link + ".md", { method: "HEAD", credentials: "omit", redirect: "error" });
      setChecked(res.ok && !!res.headers.get("content-type")?.includes("text/markdown"));
    } catch {
      setChecked(false);
    } finally {
      setChecking(false);
    }
  }
  return (
    <article className={"pub" + (selected ? " chosen" : "")}>
      <button
        ref={ref}
        className="pub-cover"
        type="button"
        aria-label={tr("打开 ", "Open ") + item.name}
        onClick={(e) =>
          onSelect && (selecting || e.shiftKey || e.ctrlKey || e.metaKey)
            ? onSelect(e)
            : interactive || live
              ? window.open((interactive ?? live)!.url, "_blank", "noopener,noreferrer")
              : action.quick(item)
        }
      >
        {cover?.layout && scale > 0 ? (
          <iframe
            tabIndex={-1}
            aria-hidden="true"
            sandbox=""
            referrerPolicy="no-referrer"
            title={item.name}
            style={{ transform: "scale(" + scale + ")" }}
            srcDoc={
              '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;;style-src &apos;unsafe-inline&apos;;img-src data:;font-src data:;base-uri &apos;none&apos;;form-action &apos;none&apos;"><style>html{overflow:hidden;background:white}</style>' +
              cover.layout
            }
          />
        ) : (
          <span className="title-cover">
            <small>
              {failed
                ? tr("封面不可用", "Preview unavailable")
                : cover
                  ? tr("标题封面", "Title cover")
                  : "HTML"}
            </small>
            <strong>{title}</strong>
          </span>
        )}
      </button>
      <div className="pub-info">
        <button
          className="pub-title"
          title={title}
          onClick={(e) => (onSelect && selecting ? onSelect(e) : action.details(item))}
        >
          {title}
        </button>
        <small title={item.name}>{item.name}</small>
        <div className="pub-details" inert={selecting}>
          <time title={dateLabel(live?.createdAt || item.updated_at)}>
            {shortDate(live?.createdAt || item.updated_at)}
          </time>
          {!interactive && live && (
            <span>
              <Eye />
              {live.accessCount}
            </span>
          )}
          {agent && (
            <button
              disabled={checking}
              onClick={verify}
              title={tr("验证匿名 Markdown 读取", "Check anonymous Markdown")}
            >
              <Bot />
              {checking
                ? "…"
                : checked === true
                  ? tr("可读", "Ready")
                  : checked === false || cover?.hasText === false
                    ? tr("待检查", "Check")
                    : tr("验证读取", "Test access")}
            </button>
          )}
          {!interactive && live && !agent && (
            <span>{live.requiresPassword ? tr("需解锁", "Locked") : tr("仅预览", "View only")}</span>
          )}
        </div>
        {link && !selecting && (
          <a className="pub-url" href={link} target="_blank" rel="noreferrer" title={link}>
            {new URL(link).pathname}
          </a>
        )}
        <div className="pub-controls" inert={selecting}>
          <Access item={item} action={action} />
          <div />
          <StarButton item={item} action={action} />
          {live?.pageUrl && live.allowDownload && (
            <button
              className="mini-action"
              title={tr("复制给 Agent", "Copy for Agent")}
              aria-label={tr("复制给 Agent", "Copy for Agent")}
              onClick={() => action.shares.copyAgent(live)}
            >
              <Bot />
            </button>
          )}
          <QuickCopy action={action} item={item} />
          {menu}
        </div>
      </div>
    </article>
  );
}
