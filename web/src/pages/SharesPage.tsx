import { Publications } from "../components/Publications";
import { tr } from "../i18n";
import { TicketButton } from "../components/Ticket";
import { displayShareUrl } from "@shared";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Bot,
  Ban,
  Copy,
  Ellipsis,
  Eye,
  Download,
  Link2,
  LockKeyhole,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { FlowMenu, GlassTabs } from "../components/glass/Controls";
import { expiryLabel } from "../components/ShareDialog";
import type { ShareTools } from "../hooks/useShares";
import { sizeLabel, errorText } from "../lib/storage";
import type { Share } from "@shared";

export function SharesPage({ tools, keyword }: { tools: ShareTools; keyword: string }) {
  const [filter, setFilter] = useState(0);

  const [pending, setPending] = useState("");
  const rows = tools.items.filter(
    (s) =>
      (!filter || (filter === 1) === (s.status === "active")) &&
      s.name.toLowerCase().includes(keyword.trim().toLowerCase()),
  );
  const [rank, setRank] = useState<"recent" | "views" | "downloads">("recent");
  if (rank !== "recent")
    rows.sort((a, b) =>
      rank === "views" ? b.accessCount - a.accessCount : b.downloadCount - a.downloadCount,
    );
  const totals = rows.reduce(
    (total, row) => ({
      active: total.active + Number(row.status === "active"),
      views: total.views + row.accessCount,
      downloads: total.downloads + row.downloadCount,
    }),
    { active: 0, views: 0, downloads: 0 },
  );
  async function toggle(share: Share) {
    const active = share.status === "active";
    if (!active && share.expiresAt !== null && share.expiresAt <= Date.now() / 1000) {
      tools.setEditing({ key: share.key, name: share.name, share, restore: true });
      return;
    }
    setPending(share.id);
    try {
      await tools.save(
        { key: share.key, name: share.name, share },
        { status: active ? "revoked" : "active" },
      );
      tools.notify(active ? tr("分享已撤销", "This share was revoked") : tr("分享已恢复", "Share restored"));
    } catch (error) {
      tools.notify(errorText(error), true);
    } finally {
      setPending("");
    }
  }
  return (
    <section className="shares-page">
      <Publications tools={tools} />
      <div className="share-toolbar glass-chrome">
        <div className="tools">
          <GlassTabs
            choices={[tr("全部", "All"), tr("生效中", "Active"), tr("已失效", "Inactive")].map((label) => ({
              label,
            }))}
            index={filter}
            onChange={setFilter}
            label={tr("分享筛选", "Filter shares")}
          />
          <small>
            {rows.length} {tr("条分享", rows.length === 1 ? "share" : "shares")}
          </small>
        </div>
        {tools.loaded && !tools.error && !!rows.length && (
          <div className="share-summary">
            <div>
              <span>{tr("生效中", "Active")}</span>
              <strong>{totals.active}</strong>
            </div>
            <div>
              <span>{tr("累计访问", "Views")}</span>
              <strong>{totals.views.toLocaleString()}</strong>
            </div>
            <div>
              <span>{tr("累计下载", "Downloads")}</span>
              <strong>{totals.downloads.toLocaleString()}</strong>
            </div>
            <select
              aria-label={tr("分享排序", "Sort shares")}
              value={rank}
              onChange={(e) => setRank(e.target.value as typeof rank)}
            >
              <option value="recent">{tr("最近创建", "Newest")}</option>
              <option value="views">{tr("访问最多", "Most viewed")}</option>
              <option value="downloads">{tr("下载最多", "Most downloaded")}</option>
            </select>
          </div>
        )}
      </div>
      {tools.error ? (
        <div role="alert" className="empty solid-content">
          {tools.error}
          <button onClick={tools.refresh}>{tr("重试", "Retry")}</button>
        </div>
      ) : !tools.loaded ? (
        <p role="status">{tr("正在读取分享…", "Loading share…")}</p>
      ) : !rows.length ? (
        <div className="empty solid-content">
          <Link2 />
          {tools.items.length
            ? tr("没有符合条件的分享", "No matching shares")
            : tr("还没有分享链接", "No shares yet")}
          <Link to="/admin/files">{tr("前往文档与页面创建分享 →", "Create a link from Documents →")}</Link>
        </div>
      ) : (
        <div className="share-list" key={filter}>
          {rows.map((share) => {
            const active = share.status === "active";
            const url = displayShareUrl(share.url);
            return (
              <article key={share.id} className="solid-content share-row">
                <div className="share-main">
                  <div>
                    <strong title={share.name}>{share.name}</strong>
                    {share.requiresPassword && (
                      <span className="protected">
                        <LockKeyhole />
                        {tr("有密码", "Protected")}
                      </span>
                    )}
                  </div>
                  <a href={share.url} title={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                  <small title={share.note || undefined}>
                    {sizeLabel(share.size)} ·{" "}
                    {share.allowDownload ? tr("允许下载", "Downloads allowed") : tr("仅预览", "Preview only")}
                    {share.note && " · " + share.note}
                  </small>
                </div>
                <div className="share-life">
                  <b className={active ? "live" : ""}>
                    {active
                      ? tr("生效中", "Active")
                      : share.status === "expired"
                        ? tr("已过期", "Expired")
                        : tr("已撤销", "Revoked")}
                  </b>
                  <small>{expiryLabel(share)}</small>
                  <div className="counters">
                    <span>
                      <Eye />
                      {tr("访问", "Views")} {share.accessCount}
                    </span>
                    <span>
                      <Download />
                      {tr("下载", "Downloads")} {share.downloadCount}
                    </span>
                  </div>
                </div>
                <div className="share-actions">
                  <button onClick={() => tools.copy(share)}>
                    <Copy />
                    {tr("复制", "Copy")}
                  </button>
                  {active && <TicketButton url={share.url} compact />}
                  <FlowMenu
                    className="share-more"
                    label={tr("更多操作 · ", "More actions · ") + share.name}
                    trigger={
                      <>
                        <Ellipsis />
                        {tr("更多", "More")}
                      </>
                    }
                    options={[
                      ...(active && share.pageUrl && share.allowDownload
                        ? [
                            {
                              icon: Bot,
                              label: tr("复制给 Agent", "Copy for Agent"),
                              action: () => void tools.copyAgent(share),
                            },
                          ]
                        : []),
                      { icon: Pencil, label: tr("编辑", "Edit"), action: () => tools.edit(share) },
                      {
                        icon: active ? Ban : RotateCcw,
                        label: active ? tr("撤销", "Revoke") : tr("恢复", "Restore"),
                        disabled: !!pending,
                        action: () => void toggle(share),
                      },
                      {
                        icon: Trash2,
                        label: tr("删除", "Delete"),
                        danger: true,
                        action: () => void tools.remove(share),
                      },
                    ]}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
