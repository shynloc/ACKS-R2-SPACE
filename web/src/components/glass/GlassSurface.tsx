import { useEffect, useRef } from "react";
import { lensMap } from "./refraction";

const surfaces = ".glass-chrome,.glass-sheet,.glass-pill,.lens";
const ns = "http://www.w3.org/2000/svg";

// Maps describe geometry only. No snapshots of page content or user images.
// The browser composites the actual background, even when it scrolls.
function attach(defs: SVGDefsElement) {
  const mounted = new Map<HTMLElement, SVGFilterElement>();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let seq = 0;
  function fit(el: HTMLElement) {
    const filter = mounted.get(el);
    const width = el.offsetWidth,
      height = el.offsetHeight;
    if (!filter || !width || !height || !ctx) return;
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    // Very long directories keep native blur without a full-height displacement layer.
    if (!radius || height > 4096) {
      el.style.removeProperty("--bend");
      return;
    }
    const map = lensMap(width, height, radius, el.classList.contains("lens"));
    canvas.width = map.w;
    canvas.height = map.h;
    ctx.putImageData(new ImageData(map.pixels, map.w, map.h), 0, 0);
    const source = document.createElementNS(ns, "feImage");
    source.setAttribute("href", canvas.toDataURL());
    source.setAttribute("preserveAspectRatio", "none");
    source.setAttribute("result", "normals");
    const displacement = document.createElementNS(ns, "feDisplacementMap");
    displacement.setAttribute("in", "SourceGraphic");
    displacement.setAttribute("in2", "normals");
    displacement.setAttribute("scale", String(map.scale));
    displacement.setAttribute("xChannelSelector", "R");
    displacement.setAttribute("yChannelSelector", "G");
    filter.replaceChildren(source, displacement);
    el.style.setProperty("--bend", "url(#" + filter.id + ")");
  }
  const pending = new Map<HTMLElement, number>();
  const resize = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      clearTimeout(pending.get(el));
      pending.set(
        el,
        window.setTimeout(
          () => {
            pending.delete(el);
            fit(el);
          },
          mounted.get(el)?.childElementCount ? 80 : 0,
        ),
      );
    }
  });
  function add(el: HTMLElement) {
    if (mounted.has(el)) return;
    const filter = document.createElementNS(ns, "filter");
    filter.id = "liquid-" + ++seq;
    filter.setAttribute("color-interpolation-filters", "sRGB");
    filter.setAttribute("x", "0");
    filter.setAttribute("y", "0");
    filter.setAttribute("width", "100%");
    filter.setAttribute("height", "100%");
    defs.append(filter);
    mounted.set(el, filter);
    resize.observe(el);
  }
  function remove(el: HTMLElement) {
    clearTimeout(pending.get(el));
    pending.delete(el);
    el.style.removeProperty("--bend");
    resize.unobserve(el);
    mounted.get(el)?.remove();
    mounted.delete(el);
  }
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      for (const element of record.addedNodes) {
        if (!(element instanceof HTMLElement)) continue;
        if (element.matches(surfaces)) add(element);
        element.querySelectorAll<HTMLElement>(surfaces).forEach(add);
      }
    }
    for (const el of mounted.keys()) if (!el.isConnected) remove(el);
  });
  document.querySelectorAll<HTMLElement>(surfaces).forEach(add);
  mutations.observe(document.body, { subtree: true, childList: true });
  return () => {
    mutations.disconnect();
    resize.disconnect();
    for (const el of mounted.keys()) remove(el);
  };
}

export function GlassOptics() {
  const ref = useRef<SVGDefsElement>(null);
  useEffect(() => {
    // WebKit can parse an SVG URL without compositing it as a backdrop.
    // Keep native frost there instead of dropping the whole filter chain.
    if (!("chrome" in window) || !CSS.supports("backdrop-filter", "url(#lens)") || !window.ResizeObserver)
      return;
    const fallback = matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)");
    let detach: (() => void) | undefined;
    function configure() {
      detach?.();
      detach = !fallback.matches && ref.current ? attach(ref.current) : undefined;
    }
    configure();
    fallback.addEventListener("change", configure);
    return () => {
      fallback.removeEventListener("change", configure);
      detach?.();
    };
  }, []);
  return (
    <svg aria-hidden="true" width="0" height="0" className="optics">
      <defs ref={ref} />
    </svg>
  );
}
