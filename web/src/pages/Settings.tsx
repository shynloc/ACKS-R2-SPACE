import { applyBrand, LanguageSwitch } from "../components/Identity";
import { tr } from "../i18n";
import { APP_DISPLAY_NAME } from "@shared";
import { prepareLogo } from "../lib/brand";
import { Link } from "react-router-dom";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  Database,
  HardDrive,
  LockKeyhole,
  ChevronLeft,
  LogOut,
  RefreshCw,
  Check,
  Layers,
  ImagePlus,
} from "lucide-react";
import {
  defaultMediaPolicy,
  type MediaPolicy,
  DEFAULT_FILE_MIB,
  MAX_FILE_MIB,
  instanceSchema,
  type SettingsState,
  type InstanceConfig,
} from "@shared";
import { api, post, errorText } from "../lib/storage";

const TicketHeader = lazy(() =>
  import("../components/TicketHeader").then((m) => ({ default: m.TicketHeader })),
);
const fields: [Exclude<keyof InstanceConfig, "mediaPolicy">, string][] = [
  ["publicBaseUrl", tr("工作台地址", "Workspace URL")],
  ["previewBaseUrl", tr("独立预览地址（可选）", "Isolated preview URL (optional)")],
  ["filesPrefix", tr("文档前缀", "Files prefix")],
  ["mediaPrefix", tr("媒体前缀", "Media prefix")],
  ["systemPrefix", tr("系统前缀", "System prefix")],
];

export function Settings({ embedded = false }: { embedded?: boolean } = {}) {
  const [state, setState] = useState<SettingsState>();
  const [config, setConfig] = useState<InstanceConfig>();
  const [error, setError] = useState(
    location.search.includes("check=failed")
      ? tr(
          "自动配置未通过验证，请核对当前地址和绑定。",
          "Automatic setup failed. Check the workspace URL and resource bindings.",
        )
      : "",
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<SettingsState>("settings", { signal: controller.signal })
      .then((result) => {
        setState(result);
        setConfig({ ...result.config, publicBaseUrl: location.origin });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, []);
  const [maintenance, report] = useState("");
  async function cleanup() {
    setBusy(true);
    report("");
    try {
      const result = await post<{ cleaned: number; remaining: number }>("uploads/cleanup", {});
      report(
        tr("已清理 ", "Removed ") +
          result.cleaned +
          tr(" 个过期会话，剩余 ", " expired sessions. Remaining ") +
          result.remaining +
          tr(" 个。", " ."),
      );
    } catch (e) {
      report(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function check(save: boolean) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const parsed = instanceSchema.safeParse(config);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue.path[0];
        const help =
          field === "mediaPolicy"
            ? "Check the media limits and enter valid hostnames for referral restrictions."
            : field === "importHosts"
              ? "Use up to 32 public hostnames without schemes, wildcards, ports or paths."
              : field === "maxFileMiB"
                ? "Choose a whole number from 1 to 4096 MiB."
                : field === "siteName"
                  ? "Use 1–40 characters for the site name."
                  : "Check the URLs and folder prefixes. Use different hosts for preview and the workspace.";
        throw new Error(tr(issue.message, help));
      }
      const result = await post<SettingsState>(save ? "settings" : "settings/check", parsed.data);
      setState(result);
      if (save) {
        setConfig(result.config);
        applyBrand(result.config);
      }
      setMessage(
        save
          ? tr("已保存，工作台已启用。", "Saved. Your workspace is ready.")
          : tr("D1 连接及 R2 写入、回读和清理均已通过。", "D1 and R2 write, read and cleanup checks passed."),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function setLogo(file: File) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const siteLogo = await prepareLogo(file);
      setConfig((prev) => (prev ? { ...prev, siteLogo } : prev));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const policy = config?.mediaPolicy ?? defaultMediaPolicy;
  function changePolicy(patch: Partial<MediaPolicy>) {
    setMessage("");
    setConfig((old) => (old ? { ...old, mediaPolicy: { ...policy, ...patch } } : old));
  }
  const ready = state?.source && state.config.publicBaseUrl === location.origin;
  return (
    <section className="settings">
      {!embedded && (
        <header className="glass-chrome">
          {ready ? (
            <a href="/admin/files">
              <ChevronLeft />
              {tr("返回工作台", "Back to workspace")}
            </a>
          ) : (
            <strong>{APP_DISPLAY_NAME}</strong>
          )}
          <form method="post" action="/api/logout">
            <button>
              <LogOut />
              {tr("退出登录", "Sign out")}
            </button>
          </form>
        </header>
      )}
      <LanguageSwitch />
      <h1>{tr("实例设置", "Instance settings")}</h1>
      {!state && !error && <p role="status">{tr("正在读取设置…", "Loading settings…")}</p>}
      {state && config && (
        <>
          <div className="binding-status solid-content">
            <h2>{tr("Cloudflare 连接", "Cloudflare connection")}</h2>
            <p>
              <Database />
              D1 · DB <b>{tr("已连接", "Connected")}</b>
            </p>
            <p>
              <HardDrive />
              R2 · BUCKET{" "}
              <b>
                {state.r2Bound
                  ? message
                    ? tr("检查通过", "Verified")
                    : tr("已绑定", "Bound")
                  : tr("未绑定", "Unbound")}
              </b>
            </p>
            <p>
              <LockKeyhole />
              {tr("管理员密钥", "Admin secrets")} <b>{tr("已配置", "Configured")}</b>
            </p>
            <small>
              {tr(
                "资源绑定由部署配置决定。更换桶或数据库需重新部署，无需在网页填写 API Token 或密码。",
                "Deployment controls resource bindings. To change the bucket or database, redeploy. Never enter API tokens or passwords here.",
              )}
            </small>
          </div>
          <form
            className="instance solid-content"
            onSubmit={(e) => {
              e.preventDefault();
              void check(true);
            }}
          >
            <h2>{tr("访问与存储", "Access & storage")}</h2>
            <small>
              {state.source === "cli"
                ? tr("来源 · CLI", "Source · CLI")
                : state.source === "manual"
                  ? tr("来源 · 手动配置", "Source · manual")
                  : tr("等待首次配置", "Awaiting setup")}{" "}
              {state.verifiedAt &&
                tr(" · 上次保存 ", " · Last saved ") + new Date(state.verifiedAt * 1000).toLocaleString()}
            </small>
            <div className="config-fields">
              {fields.map(([key, label], i) => (
                <label key={key}>
                  {label}
                  <input
                    name={key}
                    readOnly={i === 0 || (i >= 2 && state.locked)}
                    disabled={busy}
                    required={i !== 1}
                    type={i < 2 ? "url" : "text"}
                    value={config[key]}
                    onChange={(e) => {
                      setConfig({ ...config, [key]: e.target.value });
                      setMessage("");
                    }}
                  />
                </label>
              ))}
            </div>
            <small>
              {tr(
                "工作台使用当前访问地址。预览地址可留空，填写地址不会自动配置 DNS。",
                "The workspace uses the current origin. Preview is optional. Saving a URL does not configure DNS.",
              )}{" "}
              {state.previewEnabled
                ? tr("独立 HTML 预览已启用。", "Isolated HTML preview enabled.")
                : tr(
                    "未启用管理员独立预览，普通 HTML 分享仍可阅读。",
                    "Admin preview disabled. HTML sharing still works.",
                  )}{" "}
              {state.locked
                ? tr(
                    "已有配置或数据，前缀已锁定。",
                    "Prefixes are locked because settings or files already exist.",
                  )
                : tr("保存后前缀将锁定。", "Prefixes lock after you save.")}
            </small>
            <fieldset className="site-brand" disabled={busy}>
              <legend>{tr("单文件上传上限", "Upload limit")}</legend>
              <label>
                {tr("最大文件大小（MiB）", "Maximum file size (MiB)")}
                <input
                  type="number"
                  min={1}
                  max={MAX_FILE_MIB}
                  step={1}
                  required
                  name="maxFileMiB"
                  value={config.maxFileMiB === 0 ? "" : (config.maxFileMiB ?? DEFAULT_FILE_MIB)}
                  onChange={(e) => {
                    setMessage("");
                    setConfig({ ...config, maxFileMiB: e.target.value === "" ? 0 : e.target.valueAsNumber });
                  }}
                />
              </label>
              <div className="size-options">
                {[256, 512, 1024, 2048, 4096].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={(config.maxFileMiB ?? DEFAULT_FILE_MIB) === n}
                    onClick={() => {
                      setMessage("");
                      setConfig({ ...config, maxFileMiB: n });
                    }}
                  >
                    {n < 1024 ? n + " MiB" : n / 1024 + " GiB"}
                  </button>
                ))}
              </div>
              <small>
                {tr(
                  "可设置 1–4096 MiB。网页上传超过 20 MiB 的文件时自动分片，每片 8 MiB。降低上限不影响已保存的文件。",
                  "Set 1–4096 MiB. Files over 20 MiB use 8 MiB parts. Lowering the limit does not affect existing files.",
                )}
              </small>
            </fieldset>
            <fieldset className="site-brand" disabled={busy}>
              <legend>{tr("URL 导入 · 网页与 MCP", "URL imports · web & MCP")}</legend>
              <label>
                {tr("可信来源域名", "Trusted source hosts")}
                <textarea
                  name="importHosts"
                  rows={3}
                  spellCheck={false}
                  readOnly={state.deploymentImports !== undefined}
                  placeholder="images.example.org, cdn.example.org"
                  value={state.deploymentImports ?? config.importHosts ?? ""}
                  onChange={(e) => {
                    setMessage("");
                    setConfig({ ...config, importHosts: e.target.value });
                  }}
                />
              </label>
              <small>
                {state.deploymentImports !== undefined
                  ? tr(
                      "部署变量 MCP_IMPORT_HOSTS 已锁定此列表。",
                      "Deployment variable MCP_IMPORT_HOSTS controls this list.",
                    )
                  : tr(
                      "每行一个或用逗号分隔，留空关闭服务端拉取。验证并保存后立即生效。",
                      "One per line or comma-separated. Leave blank to disable server imports. Save to apply.",
                    )}
              </small>
              <small>
                {tr(
                  "只添加你信任且由固定运营方控制的公网主机。仅限 HTTPS 直链，精确匹配域名，不跟随跳转。单个文件最多 20 MiB，同时受单文件上限约束。",
                  "Use only trusted public hosts with stable ownership. HTTPS only, exact host, no redirects. Up to 20 MiB per file.",
                )}
              </small>
            </fieldset>
            <fieldset className="site-brand" disabled={busy}>
              <legend>{tr("站点品牌", "Site branding")}</legend>
              <div className="brand-fields">
                <div className="brand-sample">
                  {config.siteLogo ? (
                    <img alt={tr("站点标识预览", "Logo preview")} src={config.siteLogo} />
                  ) : (
                    <Layers />
                  )}
                </div>
                <div>
                  <label>
                    {tr("站点名称", "Site name")}
                    <input
                      name="siteName"
                      placeholder={APP_DISPLAY_NAME}
                      value={config.siteName ?? ""}
                      maxLength={40}
                      onChange={(e) => {
                        setMessage("");
                        setConfig({ ...config, siteName: e.target.value || undefined });
                      }}
                    />
                  </label>
                  <div className="brand-buttons">
                    <label className="brand-upload">
                      <ImagePlus />
                      {config.siteLogo ? tr("更换 Logo", "Change logo") : tr("上传 Logo", "Upload logo")}
                      <input
                        type="file"
                        aria-label={tr("站点 Logo", "Site logo")}
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void setLogo(file);
                        }}
                      />
                    </label>
                    {config.siteLogo && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfig({ ...config, siteLogo: undefined });
                          setMessage("");
                        }}
                      >
                        {tr("移除", "Remove")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <small>
                {tr(
                  "站名和 Logo 将显示在登录页、工作台、分享卡片和访客页。请选择 5 MB 内的 PNG、JPEG 或 WebP 图片。",
                  "The name and logo are visible on the sign-in page, workspace, share cards and visitor pages. Choose a PNG, JPEG or WebP up to 5 MB.",
                )}
              </small>
            </fieldset>
            <fieldset className="site-brand media-policy" disabled={busy}>
              <legend>{tr("图床与外链", "Media & embedding")}</legend>
              <label>
                {tr("全站图片与媒体直链", "Site-wide media access")}
                <select
                  name="mediaMode"
                  value={policy.mode}
                  onChange={(e) =>
                    changePolicy({
                      mode: e.target.value as MediaPolicy["mode"],
                      hosts: policy.mode === "hosts" && !policy.hosts?.trim() ? undefined : policy.hosts,
                    })
                  }
                >
                  <option value="public">{tr("公开 · 长期有效", "Public · no expiry")}</option>
                  <option value="hosts">{tr("限制引用来源", "Allowed referrers")}</option>
                  <option value="signed">{tr("限时签名链接", "Expiring signed links")}</option>
                </select>
              </label>
              {policy.mode === "public" ? (
                <>
                  <small>
                    {tr(
                      "允许博客、Agent 与 X Publisher 匿名取图。链接长期有效，删除或移动会影响已有引用。",
                      "Blogs, agents and X Publisher can fetch without cookies. Links last until the file moves or is removed.",
                    )}
                  </small>
                  <label>
                    {tr("缓存时间（秒，0 为禁用）", "Cache seconds (0 disables caching)")}
                    <input
                      type="number"
                      required
                      name="cacheSeconds"
                      min={0}
                      max={86400}
                      value={Number.isNaN(policy.cacheSeconds) ? "" : policy.cacheSeconds}
                      onChange={(e) => changePolicy({ cacheSeconds: e.target.valueAsNumber })}
                    />
                  </label>
                </>
              ) : (
                <>
                  <small>
                    {tr(
                      "会影响所有现有外链，包括博客配图。已缓存的副本可能保留到原缓存到期。",
                      "This affects all existing embeds. Cached copies can remain until their previous cache lifetime ends.",
                    )}
                  </small>
                  {policy.mode === "hosts" ? (
                    <>
                      <label>
                        {tr("允许的域名，逗号分隔", "Allowed hostnames, comma separated")}
                        <input
                          required
                          name="mediaHosts"
                          placeholder="blog.example.org"
                          value={policy.hosts ?? ""}
                          onChange={(e) => changePolicy({ hosts: e.target.value })}
                        />
                      </label>
                      <label className="policy-check">
                        <input
                          type="checkbox"
                          checked={policy.allowEmptyReferer}
                          onChange={(e) => changePolicy({ allowEmptyReferer: e.target.checked })}
                        />
                        {tr("允许无 Referer 请求", "Allow requests without a Referer")}
                      </label>
                      <small>
                        {tr(
                          "来源可伪造。关闭无来源请求可能阻止外部服务取图。",
                          "Referrers can be forged. Blocking empty referrers can break server-side fetching.",
                        )}
                      </small>
                    </>
                  ) : (
                    <label>
                      {tr("签名有效期（60–2592000 秒）", "Link lifetime (60–2592000 seconds)")}
                      <input
                        required
                        type="number"
                        min={60}
                        max={2592000}
                        name="linkSeconds"
                        value={policy.linkSeconds || ""}
                        onChange={(e) => changePolicy({ linkSeconds: e.target.valueAsNumber })}
                      />
                    </label>
                  )}
                </>
              )}
              <label className="policy-check">
                <input
                  type="checkbox"
                  name="agentEnabled"
                  checked={policy.agentEnabled}
                  onChange={(e) => changePolicy({ agentEnabled: e.target.checked })}
                />
                {tr("允许 Agent 二进制上传", "Enable binary agent uploads")}
              </label>
              {policy.agentEnabled && (
                <>
                  <div className="policy-limits">
                    <label>
                      {tr("上传凭据（30–600 秒）", "Grant lifetime (30–600 s)")}
                      <input
                        type="number"
                        min={30}
                        max={600}
                        name="uploadSeconds"
                        required
                        value={policy.uploadSeconds || ""}
                        onChange={(e) => changePolicy({ uploadSeconds: e.target.valueAsNumber })}
                      />
                    </label>
                    <label>
                      {tr("每张图片（1–20 MiB）", "Per image (1–20 MiB)")}
                      <input
                        type="number"
                        min={1}
                        max={20}
                        name="uploadMiB"
                        required
                        value={policy.uploadMiB || ""}
                        onChange={(e) => changePolicy({ uploadMiB: e.target.valueAsNumber })}
                      />
                    </label>
                  </div>
                  <small>
                    {tr(
                      "JPEG 和 PNG 使用一次性凭据，视频使用分片上传。均受单文件上限约束，不覆盖原文件。",
                      "Single-use grants for JPEG and PNG, multipart uploads for video. The workspace limit applies. Files are never overwritten.",
                    )}
                  </small>
                </>
              )}
            </fieldset>
            {ready && (
              <Suspense>
                <TicketHeader root={state.config.mediaPrefix} disabled={busy} />
              </Suspense>
            )}
            <div className="actions">
              <button className="secondary" type="button" disabled={busy} onClick={() => void check(false)}>
                <RefreshCw />
                {tr("仅自检", "Test only")}
              </button>
              <button className="primary" disabled={busy}>
                <Check />
                {busy ? tr("检查中…", "Checking…") : tr("验证并保存", "Verify & save")}
              </button>
            </div>
          </form>
          {ready && (
            <section className="solid-content maintenance">
              <h2>{tr("临时上传", "Temporary uploads")}</h2>
              <small>
                {tr(
                  "仅清理已超过 24 小时的上传会话及残留分片，每次最多 6 个。已保存的文件不受影响。",
                  "Clean up sessions older than 24 hours and their parts, up to six at a time. Saved files are unaffected.",
                )}
              </small>
              <button className="secondary" disabled={busy} onClick={cleanup}>
                {tr("清理过期分片", "Clean up expired uploads")}
              </button>
              {maintenance && <p role="status">{maintenance}</p>}
            </section>
          )}
        </>
      )}
      {(error || message) && (
        <div className="solid-content feedback" role={error ? "alert" : "status"}>
          {error || message}
          {!state ? (
            <button onClick={() => location.reload()}>{tr("重试", "Retry")}</button>
          ) : (
            ready &&
            (embedded ? (
              <Link to="/admin/files">{tr("进入工作台 →", "Enter workspace →")}</Link>
            ) : (
              <a href="/admin/files">{tr("进入工作台 →", "Enter workspace →")}</a>
            ))
          )}
        </div>
      )}
    </section>
  );
}
