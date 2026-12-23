import { preferredLanguage } from "@shared";

// Translate interface copy only. Protocol values, keys and user data remain intact.
export const language =
  typeof document === "undefined" ? "zh" : preferredLanguage(document.cookie, navigator.language);
export const tr = (zh: string, en: string) => (language === "en" ? en : zh);
if (typeof document !== "undefined") document.documentElement.lang = tr("zh-CN", "en");
const labels: Record<string, string> = {
  新建文件夹: "New folder",
  "从 URL 拉取": "Import from URL",
  重命名: "Rename",
  移动: "Move",
  删除: "Delete",
  创建分享: "Create share",
  打标签: "Tag",
  编辑标签: "Edit tags",
  全部: "All",
  图片: "Images",
  视频: "Videos",
  文档: "Docs",
  媒体: "Media",
  文件夹: "Folder",
  文件: "File",
  已暂停: "Paused",
  待选择: "Choose file",
  待重连: "Offline",
  校验中: "Verifying",
  取消中: "Cancelling",
  等待中: "Queued",
  准备中: "Preparing",
  拉取中: "Fetching",
  上传中: "Uploading",
  合并中: "Finalizing",
  完成: "Done",
  失败: "Failed",
  已取消: "Cancelled",
  链接: "Links",
  管理: "Manage",
  查询: "Browse",
  阅读: "Read & publish",
  上传: "Upload",
  分享: "Share",
};
export function uiLabel(value: string) {
  return language === "en" && Object.hasOwn(labels, value) ? labels[value] : value;
}
export function apiHint(code: string, hint: string) {
  if (language !== "en") {
    if (/[\u4e00-\u9fff]/.test(hint)) return hint;
    const zh: Record<string, string> = {
      invalid_request: "请求参数有误，请检查输入后重试。",
      invalid_key: "请检查名称、目录前缀和路径长度。",
      invalid_json: "请求格式有误，请刷新后重试。",
      bad_origin: "请在工作台原网址重试。",
      internal_error: "服务器处理失败，请稍后重试。",
      already_exists: "目标目录已有同名项目，请选择其他名称。",
      missing_parent: "目标目录不存在，请先创建目录。",
      busy: "正在处理另一项操作，请稍后重试。",
      missing_source: "找不到原文件，请刷新后重试。",
      too_many_objects: "含子项最多处理 40 项，请减少选择。",
      upload_not_found: "上传会话已失效，请重新上传。",
      upload_closed: "上传已结束，请刷新列表。",
      upload_expired: "续传已过期，请重新上传。",
      upload_incomplete: "分片尚未传完，请继续上传。",
      upload_too_large: "文件超出上传上限，请检查实例设置。",
      chunk_out_of_order: "分片顺序已变化，请重新核对进度。",
      size_exceeded: "上传大小与声明的文件大小不一致。",
      chunk_too_large: "分片过大，请按服务器指定大小上传。",
      file_too_large: "文件过大，请使用分片上传。",
      invalid_transport: "上传方式不匹配，请刷新后重试。",
      invalid_manifest: "校验清单与文件大小不符，请重新选择文件。",
      invalid_chunk_size: "分片长度错误，请重新选择原文件。",
      missing_chunk: "缺少临时分片，请取消后重新上传。",
      missing_size: "请提供文件大小。",
      body_too_large: "请求内容过大，请减少选择。",
      not_found: "未找到文件，请刷新列表。",
    };
    return zh[code] ?? hint;
  }
  if (!/[\u4e00-\u9fff]/.test(hint)) return hint;
  const messages: Record<string, string> = {
    header_size: "The crop exceeds 768 KiB.",
    header_source: "The original image changed. Select it again from Media.",
    header_image: "Choose an image and crop it again.",
    slug_taken: "This short address is in use.",
    invalid_expiry: "Choose a single expiry option.",
    missing_parent: "Recreate the original parent folder first.",
    tag_limit: "Use up to 32 tags per item.",
    self_import: "The workspace cannot import from its own origin.",
    unbound: "Bind an R2 bucket before continuing.",
    read_failed: "Unable to read back the test file from R2.",
    binding_mismatch: "D1 metadata does not match R2. Check the bindings.",
    origin_changed: "Verify and save the current URL in Settings.",
    confirm_publish: "Confirm that the files can be made public.",
    setup_required: "Complete the initial configuration first.",
    existing_share: "Edit the existing link instead.",
    password_required: "Enter the passcode to unlock this share.",
    download_disabled: "Downloads are disabled for this share.",
    not_folder: "Only folder shares accept a file selection.",
    invalid_target: "Select a document or choose individual files in a folder.",
    share_not_found: "This share could not be found.",
    preview_unavailable: "Preview unavailable or file missing.",
    unavailable: "The service is temporarily unavailable.",
    request_too_large: "The request was too large.",
    file_mismatch: "The contents differ. Choose the original file to keep your progress.",
    upload_closed: "The upload ended or expired. Start a new upload.",
    file_exists: "The original file was kept. Retry to pick an available name.",
    upload_too_large: "File exceeds your workspace limit. Adjust it in Settings.",
    file_too_large: "File is too large for this method. Upload the file from disk.",
    untrusted_source: "Add this public HTTPS host to trusted sources in Settings.",
    import_failed: "Check that the URL returns a complete file without redirects.",
    wrong_password: "Incorrect passcode.",
    rate_limited: "Too many attempts. Try again later.",
    already_exists: "This name is already in use.",
    not_found: "File not found.",
    prefix_locked: "Storage prefixes are locked.",
    invalid_origin: "Use the current workspace origin.",
    selection_changed: "Files changed. Refresh the list and try again.",
    check_failed: "Check D1 migrations and R2 access.",
    share_revoked: "This share has been revoked.",
    share_expired: "This share has expired.",
  };
  return messages[code] ?? "Check your input or refresh and try again.";
}
