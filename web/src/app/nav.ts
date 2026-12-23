import { tr } from "../i18n";
import { APP_DISPLAY_NAME } from "@shared";
import type { LucideIcon } from "lucide-react";
import {
  Trash2,
  FolderOpen,
  Gauge,
  Images,
  LayoutGrid,
  Link2,
  Share2,
  Files,
  UserRound,
  Settings,
} from "lucide-react";

export type NavItem = {
  to: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
};

export const desktopNav: NavItem[] = [
  { to: "/admin", label: tr("工作台", "Workspace"), shortLabel: tr("首页", "Home"), icon: LayoutGrid },
  { to: "/admin/all", label: tr("全部资产", "All assets"), shortLabel: tr("全部", "All"), icon: Files },
  {
    to: "/admin/files",
    label: tr("文档与页面", "Documents"),
    shortLabel: tr("文档", "Files"),
    icon: FolderOpen,
  },
  {
    to: "/admin/media",
    label: tr("媒体图床", "Media library"),
    shortLabel: tr("图床", "Media"),
    icon: Images,
  },
  { to: "/admin/shares", label: tr("分享管理", "Shares"), shortLabel: tr("分享", "Share"), icon: Share2 },
  { to: "/admin/trash", label: tr("回收站", "Trash"), shortLabel: tr("回收站", "Trash"), icon: Trash2 },
  {
    to: "/admin/usage",
    label: tr("用量与免费额度", "Usage & limits"),
    shortLabel: tr("用量", "Usage"),
    icon: Gauge,
  },
  {
    to: "/admin/settings",
    label: tr("实例设置", "Instance settings"),
    shortLabel: tr("设置", "Settings"),
    icon: Settings,
  },
  {
    to: "/admin/connect",
    label: tr("MCP 与 OAuth 接入", "MCP & OAuth"),
    shortLabel: tr("接入", "Connect"),
    icon: Link2,
  },
];

export const mobileTabs: NavItem[] = [
  { to: "/admin/files", label: tr("资产", "Files"), shortLabel: tr("资产", "Files"), icon: Files },
  { to: "/admin/media", label: tr("图床", "Media"), shortLabel: tr("图床", "Media"), icon: Images },
  { to: "/admin/shares", label: tr("分享", "Shares"), shortLabel: tr("分享", "Share"), icon: Share2 },
  { to: "/admin/me", label: tr("我的", "Account"), shortLabel: tr("我的", "Account"), icon: UserRound },
];

export function titleForPath(pathname: string): string {
  if (pathname === "/admin/trash") return tr("回收站", "Trash");
  if (pathname === "/admin/me") return tr("我的", "Account");
  if (pathname.startsWith("/admin/files")) return tr("文档与页面", "Documents");
  if (pathname.startsWith("/admin/media")) return tr("媒体图床", "Media library");
  if (pathname.startsWith("/admin/shares")) return tr("分享管理", "Shares");
  if (pathname.startsWith("/admin/usage")) return tr("用量与免费额度", "Usage & limits");
  if (pathname.startsWith("/admin/settings")) return tr("实例设置", "Instance settings");
  if (pathname.startsWith("/admin/connect")) return tr("MCP 与 OAuth 接入", "MCP & OAuth");
  if (pathname.startsWith("/admin/all")) return tr("全部资产", "All assets");
  if (pathname.startsWith("/admin")) return tr("工作台", "Workspace");
  if (pathname.startsWith("/s/")) return tr("分享", "Share");
  return APP_DISPLAY_NAME;
}
