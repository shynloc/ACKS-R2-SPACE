import { applyBrand } from "../components/Identity";
import { Arrival, takeArrival } from "../components/glass/Arrival";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Settings } from "../pages/Settings";
import { AppShell } from "./AppShell";
import { ShareVisitorPage } from "../pages/ShareVisitorPage";
export function App() {
  return (
    <Routes>
      <Route path="/s/*" element={<ShareVisitorPage />} />
      <Route path="*" element={<PrivateApp />} />
    </Routes>
  );
}
function PrivateApp() {
  const [arrival, setArrival] = useState<ReturnType<typeof takeArrival>>();
  const [verified, setVerified] = useState(false);
  const [readyForShell, setReadyForShell] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let expiry: number;
    async function validate() {
      try {
        const response = await fetch("/api/session", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const { expires, ready, brand } = await response.json();
        if (!ready && location.pathname !== "/admin/settings") {
          location.replace("/admin/settings");
          return;
        }
        if (controller.signal.aborted) return;
        applyBrand(brand);
        clearTimeout(expiry);
        expiry = window.setTimeout(
          () => location.replace("/admin/login"),
          Math.max(0, expires * 1000 - Date.now()),
        );
        const origin = takeArrival();
        if (origin) setArrival(origin);
        setReadyForShell(ready);
        setVerified(true);
      } catch {
        if (!controller.signal.aborted) location.replace("/admin/login");
      }
    }
    function resume(e: PageTransitionEvent) {
      if (e.persisted) location.reload();
    }
    function changed() {
      if (document.visibilityState === "visible") void validate();
    }
    void validate();
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", changed);
    return () => {
      controller.abort();
      clearTimeout(expiry);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", changed);
    };
  }, []);
  if (!verified) return null;
  return (
    <>
      <Arrival origin={arrival} />
      {!readyForShell ? (
        <Settings />
      ) : (
        <Routes>
          <Route path="/admin/*" element={<AppShell />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      )}
    </>
  );
}
