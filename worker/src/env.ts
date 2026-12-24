declare global {
  interface Env {
    PUBLISH_ORIGIN?: string;
    PUBLISH_DOMAIN?: string;
    HTML_PREVIEW_ENABLED?: string;
    MCP_IMPORT_HOSTS?: string;
    MEDIA_POLICY?: import("../../shared/src/setup").MediaPolicy;
    MAX_FILE_MIB?: number;
    ADMIN_USERNAME?: string;
    ADMIN_PASSWORD?: string;
    SESSION_SECRET?: string;
    SETUP_CONFIG?: string;
  }
}
export type AppEnv = Env;
