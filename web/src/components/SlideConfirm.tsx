import { useRef, useState } from "react";

export function SlideConfirm({
  label,
  disabled,
  confirm,
}: {
  label: string;
  disabled: boolean;
  confirm: () => void;
}) {
  const [value, set] = useState(0);
  const dragging = useRef(false);
  function finish(end: boolean) {
    dragging.current = false;
    set(0);
    if (end && !disabled) confirm();
  }
  return (
    <label className="slide">
      {label}
      <input
        aria-label={label}
        type="range"
        min={0}
        max={100}
        value={value}
        disabled={disabled}
        onPointerDown={(e) => {
          const el = e.currentTarget;
          dragging.current = e.clientX - el.getBoundingClientRect().left < 45;
          if (!dragging.current) e.preventDefault();
          else el.setPointerCapture(e.pointerId);
        }}
        onChange={(e) => set(Number(e.currentTarget.value))}
        onPointerCancel={() => finish(false)}
        onPointerUp={(e) => finish(dragging.current && e.currentTarget.value === "100")}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            set((n) => Math.min(n + 5, 100));
          }
        }}
        onKeyUp={(e) => {
          if (["ArrowRight", "ArrowUp", "End", "Enter"].includes(e.key) && e.currentTarget.value === "100")
            finish(true);
          else if (e.key === "Enter") finish(false);
        }}
        onBlur={() => finish(false)}
      />
    </label>
  );
}
