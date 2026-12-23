import { useSyncExternalStore } from "react";
import { Languages } from "lucide-react";
import { APP_DISPLAY_NAME, type SiteBrand } from "@shared";
import { tr } from "../i18n";
let current: SiteBrand = {};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const useBrand = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
export function applyBrand(brand?: SiteBrand) {
  const { siteName, siteLogo } = brand ?? {};
  const title = siteName || APP_DISPLAY_NAME;
  current = { siteName, siteLogo };
  document.title = title;
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", title);
  document.querySelector('link[rel="icon"]')?.setAttribute("href", siteLogo || "/icons/icon.svg");
  document
    .querySelector('link[rel="apple-touch-icon"]')
    ?.setAttribute("href", siteLogo || "/icons/apple-touch-icon.png");
  listeners.forEach((fn) => fn());
}
export function LanguageSwitch() {
  return (
    <button
      type="button"
      className="lang-switch"
      aria-label={tr("English", "简体中文")}
      onClick={() => {
        if (document.documentElement.hasAttribute("data-uploading")) {
          alert(tr("请在上传完成后切换语言。", "Wait for uploads to finish before switching language."));
          return;
        }
        document.cookie =
          "acks_lang=" +
          tr("en", "zh") +
          "; Max-Age=31536000; Path=/; SameSite=Lax" +
          (location.protocol === "https:" ? "; Secure" : "");
        location.reload();
      }}
    >
      <Languages />
      <span>{tr("English", "简体中文")}</span>
    </button>
  );
}
