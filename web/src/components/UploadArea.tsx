import { tr } from "../i18n";
import { useEffect, useState, type ReactNode } from "react";
import { CloudUpload } from "lucide-react";
import { dropped, type Source } from "../lib/upload";
import { errorText } from "../lib/storage";

type Props = {
  children: ReactNode;
  enabled: boolean;
  desktop: boolean;
  prefix: string;
  pick: () => void;
  submit: (files: Source[]) => void;
  notify: (s: string, error?: boolean) => void;
};

export function UploadArea({ children, enabled, desktop, prefix, pick, submit, notify }: Props) {
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    // Do not let files dropped outside the workspace navigate away from the app.
    function prevent(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
      if (e.type === "drop") setOver(false);
    }
    function clear() {
      setOver(false);
    }
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    window.addEventListener("dragend", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
      window.removeEventListener("dragend", clear);
      window.removeEventListener("blur", clear);
    };
  }, [desktop]);
  return (
    <main
      className={enabled ? "upload-area" : undefined}
      onClick={(e) => {
        if (!enabled || e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        if (target === e.currentTarget || target.matches(".scene,.asset-grid,.asset-list,.storage-body"))
          pick();
      }}
      onDragOver={(e) => {
        if (!enabled || !desktop || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOver(false);
      }}
      onDrop={async (e) => {
        if (!desktop || !enabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        setReading(true);
        try {
          const files = await dropped(e.dataTransfer);
          if (!files.length)
            throw new Error(tr("没有读到文件，请通过上传菜单选择。", "No files found. Use the upload menu."));
          submit(files);
        } catch (error) {
          notify(tr("读取失败 · ", "Read failed · ") + errorText(error), true);
        } finally {
          setReading(false);
        }
      }}
    >
      {children}
      {enabled && (over || reading) && (
        <div className="drop-mask" role="status">
          <div className="glass-sheet">
            <CloudUpload />
            <strong>
              {reading
                ? tr("正在读取文件…", "Reading files…")
                : tr("松开即可上传到当前目录", "Drop to upload to this folder")}
            </strong>
            <span>{prefix}</span>
          </div>
        </div>
      )}
    </main>
  );
}
