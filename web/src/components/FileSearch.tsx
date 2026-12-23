import { tr } from "../i18n";
import { Search, X } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
export function FileSearch({ mobile = false }: { mobile?: boolean }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const area = pathname.split("/")[2];
  const root = "/admin/" + (["media", "files", "shares"].includes(area) ? area : "all");
  const hint =
    area === "shares"
      ? tr("搜索分享", "Search shares")
      : area === "media"
        ? tr("搜索媒体", "Search media")
        : area === "files"
          ? tr("搜索文件", "Search files")
          : tr("搜索全部资产", "Search all assets");
  const keyword = params.get("keyword") || "";
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const keyword = String(new FormData(e.currentTarget).get("keyword")).trim();
        navigate(root + (keyword ? "?" + new URLSearchParams({ keyword }) : ""));
      }}
    >
      <Search />
      <input
        id="search"
        autoFocus={mobile}
        key={pathname + keyword}
        type="search"
        defaultValue={keyword}
        name="keyword"
        aria-label={hint}
        placeholder={hint}
        maxLength={256}
      />
      {keyword ? (
        <button type="button" aria-label={tr("清空搜索", "Clear search")} onClick={() => navigate(root)}>
          <X />
        </button>
      ) : mobile ? (
        <button>{tr("搜索", "Search")}</button>
      ) : (
        <kbd>⌘ K</kbd>
      )}
    </form>
  );
}
