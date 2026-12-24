import { StarButton, QuickCopy } from "../Publication";
import { uiLabel, tr } from "../../i18n";
import { Link } from "react-router-dom";
import { CopyLinks, expiryLabel } from "../ShareDialog";
import { studioImage } from "../../studio/io";
import { supported } from "../../studio/engine";
import { Crop, Maximize2, X, Download, ExternalLink, Eye, Tags, Share2 } from "lucide-react";
import { Preview } from "../Asset";
import { kind, sizeLabel, dateLabel, type Item } from "../../lib/storage";
import type { Actions } from "../../pages/StoragePage";
import { useEffect, useRef } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";

function GlassButtonGroup({ copy }: { copy: (format: string) => void }) {
  return (
    <div role="group" aria-label={tr("复制链接", "Copy link")} className="glass-button-group glass-pill">
      {[tr("直链", "URL"), "Markdown", "HTML"].map((label) => (
        <button key={label} onClick={() => copy(label)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Inspector({
  item,
  action,
  close,
  leaving,
}: {
  leaving: boolean;
  item: Item;
  action: Actions;
  close: () => void;
}) {
  const overlay = useMediaQuery("(max-width:1279px)");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (overlay) el?.showModal();
    return () => el?.close();
  }, [overlay]);
  const folder = !!item.is_folder;
  const type = kind(item);
  const share = action.shares.byKey.get(item.key);
  const body = (
    <aside className="inspector solid-content" aria-label={tr("项目详情", "Item details")}>
      <header>
        <h2>{tr("详情", "Details")}</h2>
        <div className="inspect-short">
          <StarButton item={item} action={action} />
          <QuickCopy item={item} action={action} />
        </div>
        <button className="icon-btn" aria-label={tr("关闭详情", "Close details")} onClick={close}>
          <X />
        </button>
      </header>
      <div className="preview">
        <Preview item={item} detail />
        {type === "HTML" && item.category === "files" && action.preview(item) && (
          <a href={action.preview(item)} target="_blank" rel="noreferrer">
            <Eye />
            {tr("在预览域打开", "Open isolated preview")}
          </a>
        )}
      </div>
      {studioImage(item) && (
        <div className="photo-tools">
          <button className="secondary" onClick={() => action.editImage(item, false)}>
            <Maximize2 />
            {tr("查看大图", "Full screen")}
          </button>
          {supported(item.content_type) && (
            <button className="primary" onClick={() => action.editImage(item)}>
              <Crop />
              {tr("编辑图片", "Edit image")}
            </button>
          )}
        </div>
      )}
      <h3>{item.name}</h3>
      <p className="mono">{item.key}</p>
      <dl>
        <dt>{tr("分类", "Category")}</dt>
        <dd>{item.category === "files" ? tr("文档与页面", "Documents") : tr("媒体图床", "Media library")}</dd>
        <dt>{tr("类型", "Type")}</dt>
        <dd>{uiLabel(type)}</dd>
        <dt>{folder ? tr("子项", "Items") : tr("大小", "Size")}</dt>
        <dd>{folder ? (item.count ?? "—") : sizeLabel(item.size)}</dd>
        <dt>{tr("创建时间", "Created")}</dt>
        <dd>{dateLabel(item.created_at)}</dd>
        <dt>{tr("更新时间", "Updated")}</dt>
        <dd>{dateLabel(item.updated_at)}</dd>
      </dl>
      <section>
        <h4>
          <Tags />
          {tr("标签", "Tags")}
        </h4>
        {!!item.tags?.length ? (
          <div className="tag-links">
            {item.tags.map((tag) => (
              <Link key={tag} onClick={close} to={"/admin/all?" + new URLSearchParams({ tag })}>
                #{tag}
              </Link>
            ))}
          </div>
        ) : (
          <small>{tr("暂无标签信息", "No tags yet")}</small>
        )}
      </section>
      {!folder && item.category === "media" && (
        <section>
          <h4>{tr("复制链接", "Copy link")}</h4>
          <GlassButtonGroup copy={(format) => action.copy(item, format)} />
        </section>
      )}
      {!folder && item.category === "files" && (
        <section className="inspector-sharing">
          <h4>
            <Share2 />
            {tr("分享", "Share")}
          </h4>
          {/\.html?$/i.test(item.name) ? (
            <button className="secondary" onClick={() => action.shares.open(item)}>
              <Share2 /> {tr("分享网页", "Share HTML")}
            </button>
          ) : share?.status === "active" ? (
            <>
              <small>
                {share.requiresPassword ? tr("加密分享", "Protected") : tr("已分享", "Shared")} ·{" "}
                {expiryLabel(share)}
              </small>
              <CopyLinks share={share} tools={action.shares} />
              <a className="guest-open" target="_blank" rel="noreferrer" href={share.url}>
                {tr("以访客身份查看", "View as visitor")} ↗
              </a>
              {share.pageUrl && share.allowDownload && (
                <button className="guest-open" onClick={() => action.shares.copyAgent(share)}>
                  {tr("复制给 Agent", "Copy for Agent")}
                </button>
              )}
              <button onClick={() => action.shares.edit(share)}>{tr("编辑设置", "Edit settings")}</button>
            </>
          ) : (
            <button className="secondary" onClick={() => action.shares.open(item)}>
              {share ? tr("恢复分享", "Restore share") : tr("创建分享", "Create share")}
            </button>
          )}
          <Link to={"/admin/shares?keyword=" + encodeURIComponent(item.name)} onClick={close}>
            {tr("管理分享", "Manage shares")}
          </Link>
        </section>
      )}
      {!folder && (
        <div className="open-actions">
          <a className="primary" download={item.name} href={item.path}>
            <Download />
            {tr("下载", "Download")}
          </a>
          {item.category === "media" && (
            <a className="secondary" href={item.path} target="_blank" rel="noreferrer">
              <ExternalLink />
              {tr("打开直链", "Open direct URL")}
            </a>
          )}
        </div>
      )}
      <div className="manage">
        {action.manage(item).map(({ icon: Icon, label, action, danger }) => (
          <button key={label} className={danger ? "danger" : ""} onClick={action}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
    </aside>
  );
  return overlay ? (
    <dialog
      aria-label={tr("详情", "Details")}
      ref={dialog}
      className="drawer glass-sheet"
      data-leaving={leaving}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      {body}
    </dialog>
  ) : (
    <div className="inspector-rail" data-leaving={leaving} inert={leaving}>
      {body}
    </div>
  );
}
