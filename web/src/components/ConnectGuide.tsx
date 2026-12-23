import { useState } from "react";
import { Copy, CircleCheck, Radio, TriangleAlert } from "lucide-react";
import { GlassTabs } from "./glass/Controls";
import { tr } from "../i18n";
import { clients, installCommand, checkDiscovery } from "../lib/connection";

export function ConnectGuide({ copy }: { copy: (text: string) => void }) {
  const [index, change] = useState(0);
  const [state, set] = useState<"ready" | "checking" | "ok" | "failed">("ready");
  const command = installCommand(clients[index], location.origin);
  const hints = [
    tr(
      "如果没有自动弹出授权页，运行 codex mcp login acks_space。",
      "If authorization does not start, run codex mcp login acks_space.",
    ),
    tr(
      "在当前项目进入 Claude Code，输入 /mcp，选择 acks_space 登录。",
      "Open Claude Code in this project, run /mcp and authenticate acks_space.",
    ),
    tr(
      "在浏览器确认授权后，选择允许 Hermes 使用的工具。",
      "Approve the request in your browser, then select tools for Hermes.",
    ),
    tr(
      "运行 grok mcp doctor 检查连接。若客户端没有授权入口，请先核对版本。",
      "Run grok mcp doctor. Check the client version if it offers no authorization flow.",
    ),
  ];
  async function check() {
    set("checking");
    try {
      set((await checkDiscovery(location.origin)) ? "ok" : "failed");
    } catch {
      set("failed");
    }
  }
  const prompt = tr(
    "只调用 get_storage_stats，告诉我当前工作台有多少文件、占用多少空间。不要修改任何数据。",
    "Use only get_storage_stats. Report the file count and storage used without modifying any data.",
  );
  return (
    <div className="connect-guide">
      <GlassTabs
        label={tr("选择客户端", "Choose a client")}
        choices={clients.map((label) => ({ label }))}
        index={index}
        onChange={change}
      />
      <p>
        {tr(
          "在可信终端运行。已有同名连接时，请先核对配置。",
          "Run in a trusted terminal. Check for an existing acks_space connection first.",
        )}
      </p>
      <button
        className="command"
        onClick={() => copy(command)}
        aria-label={tr("复制接入命令", "Copy setup command")}
      >
        <code>{command}</code>
        <Copy />
      </button>
      <p>
        {hints[index]}{" "}
        {tr("授权可读写、分享和永久删除文件。", "Access includes writing, sharing and permanent deletion.")}
      </p>
      <div className="check-line">
        <button disabled={state === "checking"} onClick={check}>
          {state === "ok" ? <CircleCheck /> : state === "failed" ? <TriangleAlert /> : <Radio />}
          {state === "checking" ? tr("检查中…", "Checking…") : tr("检查 OAuth 发现", "Check OAuth discovery")}
        </button>
        <span role="status">
          {state === "ok"
            ? tr(
                "发现与匿名拦截正常。请在客户端试读。",
                "Discovery and access checks passed. Test in your client.",
              )
            : state === "failed"
              ? tr(
                  "检查主域名、登录保护和 OAuth 配置。",
                  "Check the origin, access controls and OAuth configuration.",
                )
              : ""}
        </span>
      </div>
      <details>
        <summary>{tr("复制只读测试提示词", "Copy a read-only test prompt")}</summary>
        <button onClick={() => copy(prompt)}>
          {prompt}
          <Copy />
        </button>
      </details>
    </div>
  );
}
