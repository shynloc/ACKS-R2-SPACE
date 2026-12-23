import { tr } from "../i18n";
import {
  Folder,
  BookOpen,
  FileSpreadsheet,
  Presentation,
  FileText,
  FileArchive,
  CodeXml,
  Image,
  Play,
  File,
  Video,
} from "lucide-react";
import { useState } from "react";
import { type Item, kind } from "../lib/storage";

export function GlassFolderIcon() {
  return (
    <span className="folder" aria-hidden="true">
      <i />
      <span />
      <b className="glass-folder-front" />
    </span>
  );
}
export function AssetIcon({ item }: { item: Item }) {
  const type = kind(item);
  if (item.is_folder)
    return (
      <span className="file-icon" data-type="folder">
        <Folder />
      </span>
    );
  const Icon =
    type === "EPUB"
      ? BookOpen
      : /^(XLSX?|CSV)$/.test(type)
        ? FileSpreadsheet
        : /^PPTX?$/.test(type)
          ? Presentation
          : type === "HTML"
            ? CodeXml
            : type === "ZIP"
              ? FileArchive
              : type === "图片"
                ? Image
                : type === "视频"
                  ? Video
                  : ["Word", "PDF", "TXT", "MD"].includes(type)
                    ? FileText
                    : File;
  return (
    <span className="file-icon" data-type={type}>
      <Icon />
    </span>
  );
}
export function Preview({ item, detail = false }: { item: Item; detail?: boolean }) {
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  if (!failed && kind(item) === "图片")
    return (
      <img
        src={item.path + "?v=" + encodeURIComponent(item.etag || "")}
        loading="lazy"
        alt=""
        onError={() => setFailed(true)}
      />
    );
  if (!failed && kind(item) === "视频")
    return (
      <>
        <video
          src={item.path + "#t=0.1"}
          preload="metadata"
          playsInline
          muted={!detail}
          controls={detail}
          onError={() => setFailed(true)}
          onLoadedMetadata={(e) => setDuration(Math.round(e.currentTarget.duration))}
        />
        {!detail && (
          <span className="glass-badge duration">
            <Play />
            {duration > 0 && Number.isFinite(duration)
              ? Math.floor(duration / 60) + ":" + String(duration % 60).padStart(2, "0")
              : tr("视频", "Videos")}
          </span>
        )}
      </>
    );
  return <AssetIcon item={item} />;
}
