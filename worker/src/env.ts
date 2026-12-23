declare global {
  interface Env {
    HTML_PREVIEW_ENABLED?: string;
    MCP_IMPORT_HOSTS?: string;
    MAX_FILE_MIB?: number;
    ADMIN_USERNAME?: string;
    ADMIN_PASSWORD?: string;
    SESSION_SECRET?: string;
    SETUP_CONFIG?: string;
  }
}
export type AppEnv = Env;
