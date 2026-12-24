import { uiLabel, tr } from "../i18n";
import { ConnectGuide } from "../components/ConnectGuide";
import { toolGroups } from "@shared";
import { SlideConfirm } from "../components/SlideConfirm";
import { useState, useEffect, useRef } from "react";
import { Copy, KeyRound, ShieldCheck, Plus, Unplug, X, Cable } from "lucide-react";
import { api, errorText, post, dateLabel } from "../lib/storage";
type RecordItem = {
  id: string;
  name: string;
  prefix?: string;
  redirect_uris?: string;
  created_at: number;
  last_used_at?: number;
};
type Records = { clients: RecordItem[]; pats: RecordItem[] };
type Kind = keyof Records;
type Prompt = { kind: Kind; item: RecordItem } | { kind: "new" } | { kind: "all" };
export function Connect() {
  const endpoint = location.origin + "/mcp";
  const [data, setData] = useState<Records>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [token, setToken] = useState("");
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState("");
  const [error, fail] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    api<Records>("access", { signal: ctrl.signal })
      .then(setData)
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(errorText(e));
      });
    return () => ctrl.abort();
  }, [revision]);
  useEffect(() => {
    if (!prompt) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [prompt]);
  async function copy(value: string) {
    fail("");
    try {
      await navigator.clipboard.writeText(value);
      say(tr("已复制", "Copied"));
    } catch {
      fail(tr("请手动选择并复制。", "Select and copy manually."));
    }
  }
  function open(next?: Prompt) {
    setToken("");
    say("");
    fail("");
    setPrompt(next);
  }
  async function submit(form?: HTMLFormElement) {
    if (!prompt || busy) return;
    setBusy(true);
    fail("");
    say("");
    try {
      if (prompt.kind === "all") {
        await post("access/revoke-all", { confirm: true });
        location.replace("/admin/login");
        return;
      }
      if (prompt.kind === "new") {
        if (!form) return;
        const name = new FormData(form).get("name");
        setToken((await post<{ token: string }>("access/pats", { name })).token);
      } else {
        await api("access/" + prompt.kind + "/" + prompt.item.id, { method: "DELETE" });
        open();
        say(tr("已吊销访问权限", "Access revoked"));
      }
      reload((n) => n + 1);
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const feedback = error ? <p role="alert">{error}</p> : <small role="status">{notice}</small>;
  return (
    <section className="connect">
      <div className="group glass-chrome endpoint">
        <h2>
          <Cable />
          {tr("连接工作台", "Connect your workspace")}
        </h2>
        <ConnectGuide copy={copy} />
        <details>
          <summary>{tr("手动配置 · Streamable HTTP", "Manual setup · Streamable HTTP")}</summary>
          <button
            onClick={() => copy(endpoint)}
            aria-label={tr("复制 MCP 地址 ", "Copy MCP endpoint ") + endpoint}
          >
            <code>{endpoint}</code>
            <Copy />
          </button>
        </details>
        <details>
          <summary>{tr("OAuth 2.1 · PKCE 发现地址", "OAuth 2.1 · PKCE discovery")}</summary>
          {["oauth-protected-resource/mcp", "oauth-authorization-server"].map((path) => {
            const url = location.origin + "/.well-known/" + path;
            return (
              <button key={path} onClick={() => copy(url)}>
                <code>{url}</code>
                <Copy />
              </button>
            );
          })}
        </details>
        {!prompt && feedback}
      </div>
      {(["clients", "pats"] as const).map((kind) => (
        <section className="group glass-chrome" key={kind}>
          <header>
            <h2>
              {kind === "clients" ? (
                <>
                  <ShieldCheck />
                  {tr("已授权应用", "Authorized apps")}
                </>
              ) : (
                <>
                  <KeyRound />
                  {tr("个人访问令牌", "Personal tokens")}
                </>
              )}
            </h2>
            {kind === "pats" && (
              <button className="primary" onClick={() => open({ kind: "new" })}>
                <Plus />
                {tr("新建令牌", "New token")}
              </button>
            )}
          </header>
          {kind === "pats" && (
            <p>
              {tr(
                "仅供不支持 OAuth 的客户端使用。持有令牌即可管理全部文件和分享。",
                "Use for clients without OAuth. Anyone with a token can manage all files and shares.",
              )}
            </p>
          )}
          {!data ? (
            <small>{error ? tr("暂时无法读取", "Unavailable") : tr("正在读取…", "Loading…")}</small>
          ) : data[kind].length === 0 ? (
            <small>
              {kind === "clients" ? tr("暂无授权应用", "No authorized apps") : tr("暂无令牌", "No tokens")}
            </small>
          ) : (
            data[kind].map((item) => (
              <div className="grant" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  {item.redirect_uris && (
                    <small>
                      {(JSON.parse(item.redirect_uris) as string[])
                        .map((uri) => new URL(uri).host)
                        .join(" · ")}
                    </small>
                  )}
                  <small>
                    {item.prefix ? item.prefix + "…" : item.id.slice(0, 8)} ·{" "}
                    {item.last_used_at
                      ? tr("上次访问 ", "Last used ") + dateLabel(item.last_used_at)
                      : tr("创建于 ", "Created ") + dateLabel(item.created_at)}
                  </small>
                </div>
                <button aria-label={tr("吊销 ", "Revoke ") + item.name} onClick={() => open({ kind, item })}>
                  <Unplug />
                  {tr("吊销", "Revoke")}
                </button>
              </div>
            ))
          )}
        </section>
      ))}
      <details className="glass-chrome group">
        <summary>{tr("连接 Codex · OAuth 或 PAT", "Connect Codex · OAuth or PAT")}</summary>
        <p>
          {tr(
            "在终端添加服务，核对授权页中的应用和回调域名，再用工作台账号登录。已有连接需要重新授权时，运行第二条命令。",
            "Add the server in your terminal. Check the app and callback on the consent page before signing in. Use the second command to authorize an existing connection again.",
          )}
        </p>
        {["codex mcp add r2_workspace --url " + endpoint, "codex mcp login r2_workspace"].map((cmd) => (
          <button className="token-copy" key={cmd} onClick={() => copy(cmd)}>
            <code>{cmd}</code>
            <Copy />
          </button>
        ))}
        <p>
          {tr(
            "无浏览器的环境也可通过密钥管理器提供 R2_WORKSPACE_TOKEN，使用下方命令添加服务。",
            "For headless use, set R2_WORKSPACE_TOKEN through your secret manager and run the command below.",
          )}
        </p>
        <button
          className="token-copy"
          onClick={() =>
            copy(
              "codex mcp add r2_workspace --url " + endpoint + " --bearer-token-env-var R2_WORKSPACE_TOKEN",
            )
          }
        >
          <code>codex mcp add r2_workspace --url {endpoint} --bearer-token-env-var R2_WORKSPACE_TOKEN</code>
          <Copy />
        </button>
      </details>
      <details className="glass-chrome group">
        <summary>{tr("MCP 工具速查 · 30 项", "MCP tool reference · 30 tools")}</summary>
        <p>
          {tr(
            "本地图片用 prepare_media_upload 申请一次性上传，按返回地址 PUT 原文件。上传后使用 direct_url。批量上传可传入 items。",
            "For local images, use prepare_media_upload, PUT the original bytes, then use direct_url. Pass items for a batch.",
          )}
        </p>
        {Object.entries(toolGroups).map(([group, tools]) => (
          <div key={group}>
            <h2>{uiLabel(group)}</h2>
            <code>{tools.join(" · ")}</code>
          </div>
        ))}
      </details>
      <section className="group glass-chrome all-access">
        <h2>{tr("紧急退出", "Emergency sign-out")}</h2>
        <p>
          {tr(
            "丢失设备时，可一次吊销所有应用和个人令牌，并退出所有浏览器。现有文件和分享不受影响。",
            "Lost a device? Revoke all apps and tokens and sign out every browser. Existing files and shared links stay intact.",
          )}
        </p>
        <button className="secondary" onClick={() => open({ kind: "all" })}>
          {tr("吊销全部授权并退出", "Revoke all and sign out")}
        </button>
      </section>
      {prompt && (
        <dialog
          className="operation glass-sheet"
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) open();
          }}
          aria-label={prompt.kind === "new" ? tr("新建令牌", "New token") : tr("吊销权限", "Revoke access")}
        >
          <header>
            <h2>
              {prompt.kind === "new"
                ? token
                  ? tr("保存令牌", "Save token")
                  : tr("新建个人访问令牌", "New personal token")
                : tr("吊销权限", "Revoke access")}
            </h2>
            <button
              aria-label={tr("关闭", "Close")}
              className="icon-btn"
              disabled={busy}
              onClick={() => open()}
            >
              <X />
            </button>
          </header>
          {token ? (
            <>
              <p>
                {tr(
                  "令牌只显示这一次。请保存在密码管理器中。",
                  "This token is shown only once. Save it in your password manager.",
                )}
              </p>
              <button className="token-copy" onClick={() => copy(token)}>
                <code>{token}</code>
                <Copy />
              </button>
              <button className="primary" onClick={() => open()}>
                {tr("已保存，关闭", "Saved, close")}
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (prompt.kind === "new") void submit(e.currentTarget);
              }}
            >
              {prompt.kind === "new" ? (
                <>
                  <label>
                    {tr("名称", "Name")}
                    <input
                      required
                      autoFocus
                      name="name"
                      autoComplete="off"
                      maxLength={64}
                      placeholder={tr("例如，家用电脑", "For example, personal laptop")}
                    />
                  </label>
                  <p>
                    {tr(
                      "此令牌可读写和删除文件，也能创建分享，直到主动吊销。",
                      "This token can read, write, delete and share files until revoked.",
                    )}
                  </p>
                </>
              ) : prompt.kind === "all" ? (
                <p>
                  {tr(
                    "将立即吊销全部 OAuth 客户端和 PAT，同时退出包括本机在内的所有管理员会话。客户端需重新授权。",
                    "All OAuth clients and tokens will be revoked. Every admin session, including this one, will end. Clients must reauthorize.",
                  )}
                </p>
              ) : (
                <p>
                  {tr("确认吊销「", "Revoke “")}
                  {prompt.item.name}
                  {tr("」？对应的客户端将立即失去访问权限。", "”? This client will immediately lose access.")}
                </p>
              )}
              {prompt.kind === "new" ? (
                <button className="primary" disabled={busy}>
                  {busy ? tr("处理中…", "Working…") : tr("生成令牌", "Generate token")}
                </button>
              ) : (
                <SlideConfirm
                  label={
                    prompt.kind === "all"
                      ? tr("滑动以吊销全部并退出", "Slide to revoke all and sign out")
                      : tr("滑动以吊销", "Slide to revoke")
                  }
                  disabled={busy}
                  confirm={() => void submit()}
                />
              )}
            </form>
          )}
          {feedback}
        </dialog>
      )}
    </section>
  );
}
