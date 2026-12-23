import { useLens } from "./useLens";
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { usePresence } from "../../hooks/usePresence";
import { createPortal } from "react-dom";
import { Check, type LucideIcon } from "lucide-react";

type Choice = { label: string; icon?: LucideIcon };
export function GlassTabs({
  label,
  choices,
  index,
  onChange,
  compact = false,
  embedded = false,
}: {
  label: string;
  choices: Choice[];
  index: number;
  onChange: (index: number) => void;
  compact?: boolean;
  embedded?: boolean;
}) {
  const lens = useLens();
  return (
    <div
      {...lens}
      role="group"
      aria-label={label}
      className={`tabs ${embedded ? "embedded" : "glass-pill"} ${compact ? "compact" : ""}`}
      style={{ "--count": choices.length, "--index": index } as CSSProperties}
    >
      <span className="lens" />
      {choices.map(({ label, icon: Icon }, i) => (
        <button
          type="button"
          key={label}
          aria-label={label}
          title={label}
          aria-pressed={index === i}
          onClick={() => onChange(i)}
        >
          {Icon && <Icon />}
          {!compact && label}
        </button>
      ))}
    </div>
  );
}

export type Option = {
  label: string;
  icon: LucideIcon;
  action: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
};
export function FlowMenu({
  label,
  trigger,
  options,
  className = "icon-btn",
  contextPoint,
}: {
  label: string;
  trigger: ReactNode;
  options: Option[];
  contextPoint?: { x: number; y: number };
  className?: string;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number }>();
  useEffect(() => {
    if (contextPoint) {
      setAt(contextPoint);
      setOpen(true);
    }
  }, [contextPoint]);
  const { shown, leaving } = usePresence(open ? true : undefined);
  useEffect(() => {
    if (!open) return;
    const menu = panel.current!,
      button = anchor.current!;
    function position() {
      const r = button.getBoundingClientRect();
      if (at) {
        menu.style.top = Math.max(8, Math.min(at.y, innerHeight - menu.offsetHeight - 8)) + "px";
        menu.style.left = Math.max(8, Math.min(at.x, innerWidth - menu.offsetWidth - 8)) + "px";
        return;
      }
      const up = innerHeight - r.bottom < menu.offsetHeight + 14 && r.top > menu.offsetHeight + 14;
      menu.style.top =
        Math.max(
          8,
          Math.min(innerHeight - menu.offsetHeight - 8, up ? r.top - menu.offsetHeight - 8 : r.bottom + 8),
        ) + "px";
      menu.style.left =
        Math.max(12, Math.min(innerWidth - menu.offsetWidth - 12, r.right - menu.offsetWidth)) + "px";
      menu.style.transformOrigin = up ? "bottom right" : "top right";
    }
    position();
    menu.focus({ preventScroll: true });
    const close = () => setOpen(false);
    function outside(e: Event) {
      if (!menu.contains(e.target as Node) && !button.contains(e.target as Node)) close();
    }
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        button.focus();
      }
      if (["ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const nodes = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
        if (!nodes.length) return;
        const i = nodes.findIndex((el) => el === document.activeElement);
        const step = e.key === "ArrowUp" ? -1 : 1;
        const start = i < 0 && step === -1 ? 0 : i;
        nodes[(start + step + nodes.length) % nodes.length].focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", keys);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", keys);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, at]);
  return (
    <>
      <button
        type="button"
        ref={anchor}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={className}
        onClick={() => {
          setAt(undefined);
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {shown &&
        createPortal(
          <div
            ref={panel}
            role="menu"
            aria-label={label}
            tabIndex={-1}
            className="flow glass-sheet"
            inert={leaving}
            data-leaving={leaving}
          >
            {options.map(({ label, icon: Icon, action, active, danger, disabled }) => (
              <button
                role="menuitem"
                disabled={disabled}
                key={label}
                className={danger ? "danger" : ""}
                onClick={() => {
                  setOpen(false);
                  anchor.current?.focus({ preventScroll: true });
                  action();
                }}
              >
                <Icon />
                {label}
                {active && <Check />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
