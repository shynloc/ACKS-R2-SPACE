import { useBrand, LanguageSwitch } from "../Identity";
import { tr } from "../../i18n";
import { APP_DISPLAY_NAME } from "@shared";
import { NavLink } from "react-router-dom";
import { PanelLeftClose, PanelLeftOpen, HardDrive, LogOut } from "lucide-react";
import { desktopNav } from "../../app/nav";
import { ThemeToggle, type ThemeProps } from "./ThemeToggle";
import { storageLabel, type Stats } from "../../lib/storage";

export function Sidebar({
  collapsed,
  toggle,
  theme,
  stats,
}: {
  collapsed: boolean;
  toggle: () => void;
  theme: ThemeProps;
  stats?: Stats;
}) {
  const { siteName, siteLogo } = useBrand();
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside className="glass-chrome sidebar">
      <div className="identity">
        <span className="brand">
          <img src={siteLogo || "/icons/icon.svg"} alt="" />
        </span>
        <strong title={siteName || APP_DISPLAY_NAME}>{siteName || APP_DISPLAY_NAME}</strong>
        <button
          type="button"
          className="icon-btn"
          onClick={toggle}
          aria-label={collapsed ? tr("展开侧栏", "Expand sidebar") : tr("收起侧栏", "Collapse sidebar")}
        >
          <Toggle />
        </button>
      </div>
      <nav aria-label={tr("主导航", "Main navigation")}>
        {desktopNav.map(({ icon: Icon, label, to }) => (
          <NavLink key={to} to={to} end={to === "/admin"} title={label} aria-label={label}>
            <Icon />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <footer>
        {stats && (
          <NavLink className="capacity" to="/admin/usage">
            <span>
              <HardDrive />
              {tr("存储空间", "Storage")}
            </span>
            <progress
              aria-label={tr("已用存储", "Storage used")}
              max={10000000000}
              value={Math.min(stats.total.bytes + (stats.trash_bytes ?? 0), 10000000000)}
            />
            <small>{storageLabel(stats.total.bytes + (stats.trash_bytes ?? 0))} / 10 GB</small>
          </NavLink>
        )}
        <form action="/api/logout" method="post" className="logout">
          <button title={tr("退出登录", "Sign out")} aria-label={tr("退出登录", "Sign out")}>
            <LogOut />
            <span>{tr("退出登录", "Sign out")}</span>
          </button>
        </form>
        <LanguageSwitch />
        <ThemeToggle {...theme} />
      </footer>
    </aside>
  );
}
