import { useState } from "react";
import { ArrowUpRight, Database, Globe, HardDrive, Layers, RefreshCw, Workflow } from "lucide-react";
import { MIB, DEFAULT_FILE_MIB, transferEstimate } from "@shared";
import { language, tr } from "../i18n";
import { storageLabel as storage, type Stats } from "../lib/storage";

const number = new Intl.NumberFormat(language === "en" ? "en-US" : "zh-CN");
function Forecast({ limit }: { limit: number }) {
  const [size, setSize] = useState(String(Math.min(220, limit)));
  const [quantity, setQuantity] = useState("1");
  const mb = Number(size),
    count = Number(quantity);
  const valid =
    Number.isInteger(mb) && mb >= 1 && mb <= limit && Number.isInteger(count) && count >= 1 && count <= 10000;
  const options = [
    ["browser", tr("网页", "Browser"), Globe],
    ["mcp", "MCP", Workflow],
  ] as const;
  return (
    <section className="forecast glass-chrome">
      <header>
        <div>
          <h2>{tr("上传用量试算", "Upload estimate")}</h2>
          <p>
            {tr(
              "比较同一批新文件通过网页或 Agent 上传的开销。",
              "Compare uploading the same new files from the browser or an agent.",
            )}
          </p>
        </div>
        <strong aria-live="polite">{valid ? storage(mb * MIB * count) : "—"}</strong>
      </header>
      <div className="forecast-inputs">
        <label>
          {tr("单个文件大小", "Size per file")}
          <span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={limit}
              value={size}
              onChange={(e) => setSize(e.target.value)}
            />{" "}
            MiB
          </span>
        </label>
        <label>
          {tr("文件数量", "File count")}
          <span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={10000}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </span>
        </label>
      </div>
      {valid ? (
        <div aria-live="polite">
          <table>
            <thead>
              <tr>
                <th>{tr("上传方式", "Method")}</th>
                <th>{tr("请求数", "Requests")}</th>
                <th>{tr("A 类操作", "Class A")}</th>
                <th>{tr("B 类操作", "Class B")}</th>
              </tr>
            </thead>
            <tbody>
              {options.map(([id, label, Icon]) => {
                const result = transferEstimate(mb * MIB, id);
                return (
                  <tr key={id}>
                    <th scope="row">
                      <span>
                        <Icon />
                        {label}
                      </span>
                    </th>
                    <td>{number.format(count * result.calls)}</td>
                    <td>{number.format(count * result.classA)}</td>
                    <td>{number.format(count * result.classB)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {options.some(([id]) => transferEstimate(mb * MIB, id).calls * count > 100000) && (
            <p className="limit-alert">
              {tr(
                "若在一天内执行，至少一种方式会超过 Workers Free 的每日 10 万次请求额度。",
                "At least one method would exceed the Workers Free daily allowance of 100,000 requests in a single day.",
              )}
            </p>
          )}
        </div>
      ) : (
        <p role="alert">
          {tr("请输入整数，文件大小 1–", "Enter whole numbers. Size: 1–")}
          {limit}
          {tr(" MiB，数量 1–10,000。", " MiB. Count: 1–10,000.")}
        </p>
      )}
      <p>
        {tr(
          "按默认分片、已声明文件大小估算。仅含上传请求和 R2 操作，不计重试、覆盖、目录刷新或下载。试算不会上传文件。",
          "Uses the default part sizes and declared file size. Excludes retries, overwrites, directory refreshes and downloads. No files are uploaded.",
        )}
      </p>
    </section>
  );
}

export function Usage({ stats, refresh }: { stats: Stats; refresh: () => void }) {
  const rows = [
    [tr("当前存储", "Stored now"), stats.total.bytes + (stats.trash_bytes ?? 0), 1e10, HardDrive],
    [tr("A 类操作", "Class A"), stats.usage.class_a_ops, 1e6, Layers],
    [tr("B 类操作", "Class B"), stats.usage.class_b_ops, 1e7, Database],
  ] as const;
  return (
    <div className="usage-page">
      <header>
        <h1>{tr("用量概览", "Usage overview")}</h1>
        <button
          className="icon-btn glass-pill"
          aria-label={tr("刷新用量", "Refresh usage")}
          onClick={refresh}
        >
          <RefreshCw />
        </button>
      </header>
      <div className="usage">
        {rows.map(([name, value, max, Icon], i) => (
          <section key={name} className="solid-content">
            <h2>
              <Icon />
              {name}
            </h2>
            <strong>{i ? number.format(value) : storage(value)}</strong>{" "}
            <span>/ {i ? number.format(max) : "10 GB"}</span>
            <progress
              value={Math.min(value, max)}
              max={max}
              className={value >= max ? "over" : value >= max * 0.8 ? "warning" : ""}
              aria-label={name}
            />
            <small>
              {i
                ? tr("本月估算 · UTC", "Month to date · UTC")
                : tr("文档 ", "Files ") +
                  storage(stats.files.bytes) +
                  tr(" · 媒体 ", " · Media ") +
                  storage(stats.media.bytes) +
                  (stats.trash_bytes ? tr(" · 回收站 ", " · Trash ") + storage(stats.trash_bytes) : "")}
            </small>
          </section>
        ))}
      </div>
      <p>
        {tr(
          "额度按 R2 标准存储显示，整个账号共享。本页仅统计本实例。存储为当前文件快照，实际按每日峰值计算 GB 月。",
          "R2 Standard allowances are shared across the account. This workspace shows current file sizes, while billing uses daily peaks in GB-months.",
        )}{" "}
        <a href="https://developers.cloudflare.com/r2/pricing/" target="_blank" rel="noreferrer">
          {tr("计费说明", "Pricing")}
          <ArrowUpRight />
        </a>
      </p>
      <Forecast limit={(stats.max_file_bytes ?? DEFAULT_FILE_MIB * MIB) / MIB} />
    </div>
  );
}
