import { tr } from "../../i18n";
import { useLens } from "../glass/useLens";
import { Link, useLocation } from "react-router-dom";
import { mobileTabs } from "../../app/nav";
export function MobileTabBar() {
  const lens = useLens();
  const path = useLocation().pathname;
  const active = path.startsWith("/admin/media")
    ? 1
    : path.startsWith("/admin/shares")
      ? 2
      : /^\/admin\/(trash|connect|usage|me)/.test(path)
        ? 3
        : 0;
  return (
    <nav
      {...lens}
      className={`mobile-tabs glass-chrome tab-${active}`}
      aria-label={tr("底部导航", "Bottom navigation")}
    >
      <span className="lens" />
      {mobileTabs.map(({ to, icon: Icon, label }, i) => (
        <Link draggable={false} key={to} to={to} aria-current={i === active ? "page" : undefined}>
          <Icon />
          {label}
        </Link>
      ))}
    </nav>
  );
}
