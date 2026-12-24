export const toolGroups = {
  上传: [
    "prepare_media_upload",
    "upload_from_url",
    "upload_batch_urls",
    "upload_from_base64",
    "upload_init",
    "upload_chunk",
    "upload_finish",
    "upload_abort",
  ],
  查询: ["list_objects", "list_folders", "search_objects", "get_info", "check_exists", "get_storage_stats"],
  阅读: ["read_file", "read_document", "get_markdown", "read_share", "get_document_outline", "publish_page"],
  管理: ["create_folder", "update_tags", "rename_object", "move_object", "delete_objects"],
  链接: ["get_links"],
  分享: ["create_share", "update_share", "list_shares", "revoke_share"],
} as const;
export type WorkspaceTool = (typeof toolGroups)[keyof typeof toolGroups][number];
