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
  const types =
    scope === "media"
      ? ["all", "image", "video", "gif"]
      : scope === "files"
        ? ["all", "html", "word", "pdf", "zip"]
        : ["all", "files", "media"];
  const orders = ["recent", "az", "za", "large", "small"];
  const sort = Math.max(0, orders.indexOf(params.get("sort") ?? ""));
  const filter = Math.max(0, types.indexOf(params.get("filter") ?? ""));
  const offset = Math.min(100000000, Math.max(0, Math.floor(Number(params.get("start")) || 0)));
  const tag = params.get("tag")?.trim() || "";
  const limit = page ? 40 : 8;
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    sort: orders[sort],
    filter: types[filter],
  });
  if (!page) query.set("home", "1");
  if (keyword) query.set("keyword", keyword);
  if (tag) query.set("tag", tag);
  const encoded = query.toString();
  const key = JSON.stringify([scope, relative, encoded]);
  function update(field: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("start");
    if (value) next.set(field, value);
    else next.delete(field);
    setParams(next);
  }
  const paging = {
    sort,
    filter,
    offset,
    tag,
    hasNext,
    limit,
    setFilter: (i: number) => update("filter", types[i]),
    setSort: (i: number) => update("sort", orders[i]),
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
        if (!keyword && !tag) search.set("prefix", zones[scope] + relative);
      }
      const result = await api<{ items: StorageItem[]; more: boolean }>("browse?" + search, { signal });
      if (signal.aborted) return;
      setItems(result.items.map((item) => asset(item, zones)));
      setNext(result.more);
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
