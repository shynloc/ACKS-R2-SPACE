import { useLayoutEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { parseMetaResponse, type StorageItem, type Category } from "@shared";
import { api, asset, errorText, type Item, type Stats, type Zones } from "../lib/storage";

export function useLibrary(
  scope: Category | "all" | null,
  relative: string,
  keyword: string,
  revision: number,
  page: string,
) {
  const [items, setItems] = useState<Item[]>([]);
  const [zones, setZones] = useState<Zones>();
  const [stats, setStats] = useState<Stats>();
  const [params, setParams] = useSearchParams();
  const [hasNext, setNext] = useState(false);
  const [total, setTotal] = useState(0);
  const types =
    page === "pages"
      ? ["html"]
      : scope === "media"
        ? ["all", "image", "video", "gif"]
        : scope === "files"
          ? ["all", "document", "office", "book", "zip", "html", "word", "pdf", "text"]
          : ["all", "files", "media", "html", "book", "office", "zip", "pdf", "text"];
  const orders = [
    "recent",
    "oldest",
    "az",
    "za",
    "large",
    "small",
    "created",
    "first",
    "type",
    "typeDesc",
    "visits",
    "fewest",
    "published",
  ];
  const sort = orders.includes(params.get("sort") || "") ? params.get("sort")! : "recent";
  const filter = types.includes(params.get("filter") || "") ? params.get("filter")! : types[0];
  const flat = scope === "all" || page === "pages";
  const pin = params.has("pin") ? params.get("pin") === "1" : !flat;
  const offset = Math.min(100000000, Math.max(0, Math.floor(Number(params.get("start")) || 0)));
  const tag = params.get("tag")?.trim() || "";
  const limit = page === "pages" ? 18 : page ? 40 : 6;
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    sort,
    filter,
    pin: pin ? "1" : "0",
    count: "1",
  });
  if (flat) query.set("deep", "1");
  if (page === "favorites") query.set("starred", "1");
  for (const name of ["since", "minBytes", "maxBytes", "ext", "state"])
    if (params.get(name)) query.set(name, params.get(name)!);
  if (!page) query.set("home", "1");
  if (keyword) query.set("keyword", keyword);
  if (tag) query.set("tag", tag);
  const encoded = query.toString();
  const key = JSON.stringify([scope, relative, encoded]);
  function apply(fields: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete("start");
    for (const [field, value] of Object.entries(fields))
      if (value) next.set(field, value);
      else next.delete(field);
    setParams(next);
  }
  function update(field: string, value: string) {
    apply({ [field]: value });
  }
  const paging = {
    sort,
    filter,
    total,
    types,
    pin,
    apply,
    params,
    page,
    offset,
    tag,
    hasNext,
    limit,
    setFilter: (value: string) => update("filter", value),
    setSort: (value: string) => update("sort", value),
    move: (delta: number) => update("start", String(Math.max(0, offset + delta * limit))),
    clearTag: () => update("tag", ""),
  };
  const [loaded, setLoaded] = useState("");
  const loading = !!scope && loaded !== key;
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    api<Stats>("stats", { signal })
      .then(setStats)
      .catch(() => {
        if (!signal.aborted) setStats(undefined);
      });
    return () => controller.abort();
  }, [revision, page]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    async function load() {
      const { zones } = parseMetaResponse(await api("meta", { signal }));
      if (signal.aborted) return;
      setZones(zones);
      if (!scope) return;
      const search = new URLSearchParams(encoded);
      if (scope !== "all") {
        search.set("category", scope);
        if (!flat && !keyword && !tag) search.set("prefix", zones[scope] + relative);
      }
      const result = await api<{ items: StorageItem[]; more: boolean; total: number }>("browse?" + search, {
        signal,
      });
      if (signal.aborted) return;
      setItems(result.items.map((item) => asset(item, zones)));
      setNext(result.more);
      setTotal(result.total);
      setLoaded(key);
    }
    load()
      .catch((e) => {
        if (!signal.aborted) {
          setItems([]);
          setNext(false);
          setError(errorText(e));
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoaded(key);
      });
    return () => controller.abort();
  }, [scope, relative, keyword, tag, encoded, revision, key]);
  return { items, zones, stats, loading, error, paging };
}
