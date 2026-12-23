// Progressive enhancement only. The browser submits the form and follows the
// Worker redirect. Never read the fields or persist any part of the form.
(() => {
  const form = document.querySelector("form");
  const button = form.querySelector("button");
  const label = button.querySelector(".label");
  const english = document.documentElement.lang === "en";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const marker = "workspace:arrival";
  let start,
    progress = 0,
    moved = false,
    pending = false;
  const distance = () => button.clientWidth - button.querySelector(".thumb").offsetWidth - 8;

  function reset() {
    start = undefined;
    progress = 0;
    button.classList.remove("dragging");
    button.style.removeProperty("--offset");
    button.style.removeProperty("--hint");
  }
  function restore() {
    try {
      sessionStorage.removeItem(marker);
    } catch {}
    reset();
    pending = false;
    moved = false;
    button.classList.remove("pending");
    button.removeAttribute("aria-busy");
    label.textContent = english ? "Slide or click to sign in" : "滑动或点击登录";
  }
  restore();
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) restore();
  });
  button.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0 || pending) return;
    moved = false;
    if (e.clientX - button.getBoundingClientRect().left > 66) return;
    start = e.clientX;
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener("pointermove", (e) => {
    if (start === undefined || !e.isPrimary) return;
    const dx = e.clientX - start;
    if (!moved && Math.abs(dx) < 5) return;
    moved = true;
    const x = Math.min(distance(), Math.max(0, dx));
    progress = x / distance();
    button.classList.add("dragging");
    button.style.setProperty("--offset", x + "px");
    button.style.setProperty("--hint", String(Math.max(0.12, 1 - progress * 1.9)));
  });
  button.addEventListener("pointercancel", () => {
    moved = false;
    reset();
  });
  button.addEventListener("pointerup", (e) => {
    if (start === undefined || !e.isPrimary) return;
    const commit = moved && progress >= 0.94;
    reset();
    if (commit) form.requestSubmit(button);
  });
  button.addEventListener("click", (e) => {
    if (moved && e.detail > 0) e.preventDefault();
    moved = false;
  });
  form.addEventListener("submit", (e) => {
    if (pending) {
      e.preventDefault();
      return;
    }
    pending = true;
    const rect = button.getBoundingClientRect();
    button.style.setProperty("--end", distance() + "px");
    button.classList.add("pending");
    button.setAttribute("aria-busy", "true");
    label.textContent = english ? "Signing in…" : "正在验证";
    if (reduced.matches) return;
    try {
      sessionStorage.setItem(
        marker,
        JSON.stringify({ x: rect.right - 31, y: rect.top + rect.height / 2, time: Date.now() }),
      );
    } catch {}
  });
})();
