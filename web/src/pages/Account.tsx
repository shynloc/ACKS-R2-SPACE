import { LanguageSwitch } from "../components/Identity";
import { ChartNoAxesCombined, Star, Globe } from "lucide-react";
import { tr } from "../i18n";
import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { Trash2, ChevronRight, Link2, Files, Gauge, LogOut, Settings } from "lucide-react";
import { Usage } from "./Usage";
import { type Stats } from "../lib/storage";
import { ThemeToggle, type ThemeProps } from "../components/layout/ThemeToggle";

const Connect = lazy(() => import("./Connect").then(({ Connect }) => ({ default: Connect })));

export function Account({
  page,
  stats,
  theme,
  refresh,
}: {
  page: string;
  stats?: Stats;
  theme: ThemeProps;
  refresh: () => void;
}) {
  if (page === "usage") {
    if (!stats)
      return (
        <div className="empty solid-content">
          <p>{tr("正在获取用量信息", "Loading usage")}</p>
          <button onClick={refresh}>{tr("重新读取", "Retry")}</button>
        </div>
      );
    return <Usage stats={stats} refresh={refresh} />;
  }
  if (page === "me")
    return (
      <>
        <div className="group solid-content">
          <Link to="/admin/all">
            <Files />
            {tr("全部资产", "All assets")}
            <ChevronRight />
          </Link>
          <Link to="/admin/pages">
            <Globe />
            {tr("网页", "Pages")}
            <ChevronRight />
          </Link>
          <Link to="/admin/favorites">
            <Star />
            {tr("收藏", "Favorites")}
            <ChevronRight />
          </Link>
          <Link to="/admin/analytics">
            <ChartNoAxesCombined />
            {tr("访问统计", "Analytics")}
            <ChevronRight />
          </Link>
          <Link to="/admin/trash">
            <Trash2 />
            {tr("回收站", "Trash")}
            <ChevronRight />
          </Link>
          <Link to="/admin/usage">
            <Gauge />
            {tr("用量与免费额度", "Usage & limits")}
            <ChevronRight />
          </Link>
          <Link to="/admin/settings">
            <Settings />
            {tr("实例设置", "Instance settings")}
            <ChevronRight />
          </Link>
          <Link to="/admin/connect">
            <Link2 />
            {tr("MCP 与 OAuth 接入", "MCP & OAuth")}
            <ChevronRight />
          </Link>
        </div>
        <div className="group solid-content">
          <h2>{tr("外观", "Appearance")}</h2>
          <LanguageSwitch />
          <ThemeToggle {...theme} />
          <form action="/api/logout" method="post" className="logout">
            <button>
              <LogOut />
              {tr("退出登录", "Sign out")}
            </button>
          </form>
        </div>
      </>
    );
  return (
    <Suspense fallback={<p role="status">{tr("正在读取…", "Loading…")}</p>}>
      <Connect />
    </Suspense>
  );
}
