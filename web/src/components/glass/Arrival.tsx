import { Check } from "lucide-react";
import crest from "./crest.svg";
import echo from "./echo.svg";
import { useEffect, useState, type CSSProperties } from "react";

const marker = "workspace:arrival";

// A hint for drawing, never an authentication signal. Called only after the
// protected session endpoint succeeds. Consume once so refresh doesn't replay it.
export function takeArrival() {
  try {
    const raw = sessionStorage.getItem(marker);
    if (!raw) return;
    sessionStorage.removeItem(marker);
    const { x, y, time } = JSON.parse(raw);
    if (
      ![x, y, time].every(Number.isFinite) ||
      Date.now() - time > 30000 ||
      matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)").matches
    )
      return;
    const cx = Math.min(innerWidth, Math.max(0, x)),
      cy = Math.min(innerHeight, Math.max(0, y));
    const radius = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
    return {
      "--expand": (radius * 1.14) / 224,
      "--cx": cx + "px",
      "--cy": cy + "px",
      "--extent": Math.ceil(radius * 1.14) + "px",
    } as CSSProperties;
  } catch {
    return;
  }
}

export function Arrival({ origin }: { origin?: CSSProperties }) {
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!origin) return;
    const timer = setTimeout(() => setFinished(true), 1870);
    return () => clearTimeout(timer);
  }, [origin]);
  if (!origin || finished) return null;
  return (
    <div aria-hidden="true" className="arrival" style={origin}>
      <div className="arrival-veil" />
      <div className="arrival-flare" />
      <div className="arrival-wave">
        <img src={crest} alt="" fetchPriority="high" />
      </div>
      <div className="arrival-echo">
        <img src={echo} alt="" />
      </div>
      <span>
        <Check />
      </span>
    </div>
  );
}
