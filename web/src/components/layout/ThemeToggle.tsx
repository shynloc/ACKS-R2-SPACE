import { tr } from "../../i18n";
import { Monitor, Sun, Moon } from "lucide-react";
import type { ThemePreference } from "../../hooks/useTheme";
import { GlassTabs } from "../glass/Controls";
const themes: ThemePreference[] = ["light", "dark", "system"];
export type ThemeProps = { preference: ThemePreference; setPreference: (t: ThemePreference) => void };
export function ThemeToggle({ preference, setPreference }: ThemeProps) {
  return (
    <GlassTabs
      label={tr("主题", "Appearance")}
      embedded
      compact
      choices={[
        { label: tr("浅色", "Light"), icon: Sun },
        { label: tr("深色", "Dark"), icon: Moon },
        { label: tr("跟随系统", "System"), icon: Monitor },
      ]}
      index={themes.indexOf(preference)}
      onChange={(i) => setPreference(themes[i])}
    />
  );
}
