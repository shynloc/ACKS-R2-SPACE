import { apiHint, tr } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Send, Ticket as TicketIcon, X } from "lucide-react";
import type { VisitorInfo } from "@shared";
import { errorText } from "../lib/storage";
import { usePresence } from "../hooks/usePresence";

export function TicketButton({ url, compact = false }: { url: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { shown, leaving } = usePresence(open ? true : undefined);
  return (
    <>
      <button
        type="button"
        className="ticket-button"
        aria-label={tr("生成分享卡", "Create share card")}
        onClick={() => setOpen(true)}
      >
        <TicketIcon />
        {compact ? tr("卡片", "Card") : tr("分享卡", "Share card")}
      </button>
      {shown &&
        createPortal(
          <TicketDialog url={url} leaving={leaving} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

function TicketDialog({ url, leaving, close }: { url: string; leaving: boolean; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [card, setCard] = useState<{ file: File; src: string }>();
  const [error, setError] = useState("");
  const [expires, setExpires] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const controller = new AbortController();
    let src = "";
    async function generate() {
      const path = new URL(url).pathname.slice(3);
      // Refresh metadata on demand so revoked and expired links fail closed.
      const [response, { renderTicket }] = await Promise.all([
        fetch("/api/public/shares/" + path + "?meta=1", { signal: controller.signal, cache: "no-store" }),
        import("../lib/ticket"),
      ]);
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.hint ? apiHint(data.code, data.hint) : tr("分享已失效。", "This share is unavailable."),
        );
      const info: VisitorInfo = data;
      const file = await renderTicket(info, info.stableUrl ?? url);
      if (controller.signal.aborted) return;
      src = URL.createObjectURL(file);
      setCard({ file, src });
      setExpires(info.expiresAt);
    }
    generate().catch((e) => {
      if (!controller.signal.aborted) setError(errorText(e));
    });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
      el.close();
    };
  }, [url]);
  const native = card && navigator.canShare?.({ files: [card.file] });
  async function share() {
    if (!card) return;
    if (expires && expires * 1000 <= Date.now()) {
      setError(tr("分享已过期。", "This share has expired."));
      return;
    }
    try {
      await navigator.share({ files: [card.file] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError(
          tr("系统分享未完成，请保存图片后转发。", "Sharing failed. Save the image and share it manually."),
        );
    }
  }
  return (
    <dialog
      ref={ref}
      className="ticket-dialog glass-sheet"
      data-leaving={leaving}
      aria-label={tr("分享卡", "Share card")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{tr("分享卡", "Share card")}</h2>
        <button className="icon-btn" aria-label={tr("关闭分享卡", "Close card")} onClick={close}>
          <X />
        </button>
      </header>
      {card ? (
        <>
          <img src={card.src} alt={card.file.name} width="1080" height="1440" />
          <div className="ticket-tools">
            <a
              className={native ? "secondary" : "primary"}
              href={card.src}
              download={card.file.name}
              onClick={(event) => {
                if (expires && expires * 1000 <= Date.now()) {
                  event.preventDefault();
                  setError(tr("分享已过期。", "This share has expired."));
                }
              }}
            >
              <Download />
              {tr("保存图片", "Save image")}
            </a>
            {native && (
              <button className="primary" onClick={share}>
                <Send />
                {tr("系统分享", "Share image")}
              </button>
            )}
          </div>
        </>
      ) : (
        !error && <p role="status">{tr("正在生成分享卡…", "Creating card…")}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
