import { Parser } from "htmlparser2";
import { MIB } from "../../shared/src/storage";
import { Storage, StorageError } from "./storage/core";

export type Source = { object_key: string; name: string; size: number; etag: string };
export const isHtml = (name: string) => /\.html?$/i.test(name);
export const readable = (name: string) =>
  /\.(html?|md|markdown|txt|csv|json|log|xml|ya?ml|pdf|docx)$/i.test(name);
const office = (name: string) => /\.(docx|pdf)$/i.test(name);
export const withinLimit = (item: Pick<Source, "name" | "size">) =>
  item.size <= (office(item.name) ? 6 : 20) * MIB;
export const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const invalid = () => new StorageError(422, "unreadable", "无法提取正文，请检查文件格式或提供含文字的版本。");
const tooLarge = () => new StorageError(413, "reader_limit", "超出阅读上限，请分拆文件。");
export async function sourceBytes(s: Storage, item: Source) {
  if (!readable(item.name)) throw invalid();
  if (!withinLimit(item)) throw tooLarge();
  const obj = await s.get(item.object_key);
  if (!obj || obj.etag !== item.etag || obj.size !== item.size)
    throw new StorageError(404, "not_found", "文件不可用。");
  return obj;
}
const skip = new Set(
  "script style head title template noscript iframe object svg button dialog nav form".split(" "),
);
const blocks = new Set(
  "article section main p ul ol div blockquote figure figcaption header footer aside table pre".split(" "),
);
const heading = /^h[1-6]$/;
function link(raw: string | undefined) {
  if (!raw || raw.length > 2048) return "";
  try {
    const u = new URL(raw);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}

// Strip the heavy data URI payloads before tokenizing document text.
function lightweight(source: string) {
  return source.replace(/data:[a-z0-9+./-]+(?:;charset=[\w-]+)?;base64,[A-Za-z0-9+/=\r\n]+/gi, "");
}
export function extractHtml(source: string) {
  let md = "",
    txt = "",
    title = "",
    muted = 0,
    pre = 0,
    body = false,
    tableRow = 0,
    cells = 0;
  const stack: { muted: boolean; href: string; title: boolean; heading: boolean; verbatim: boolean }[] = [];
  const warnings = new Set<string>();
  const write = (a: string, b = a) => {
    md += a;
    txt += b;
    if (md.length > 2 * MIB) throw tooLarge();
  };
  const br = (n = 2) => write("\n".repeat(n));
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (stack.length >= 256) throw invalid();
      if (tag === "body" && !body) {
        body = true;
        md = txt = "";
      }
      if (tag === "script") warnings.add("scripts");
      if ((tag === "img" && attrs.src) || (tag === "link" && attrs.rel === "stylesheet"))
        warnings.add("external-assets");
      const entry = {
        verbatim: tag === "pre" || /white-space:\s*(?:pre|pre-wrap)/i.test(attrs.style || ""),
        heading: heading.test(tag),
        muted:
          (skip.has(tag) && !(tag === "button" && attrs.class === "zoom")) ||
          attrs.hidden !== undefined ||
          attrs["aria-hidden"] === "true",
        href: tag === "a" ? link(attrs.href) : "",
        title: tag === "title",
      };
      stack.push(entry);
      if (!muted && tag === "i") write(" ");
      if (entry.muted) muted++;
      if (muted) return;
      if (blocks.has(tag) || heading.test(tag)) br();
      if (heading.test(tag)) write("#".repeat(Number(tag[1])) + " ", "");
      if (entry.verbatim) {
        pre++;
        write("```\n", "");
      }
      if (tag === "br" && !stack.some((x) => x.heading)) br(1);

      if (tag === "li") write("\n- ");
      if (tag === "blockquote") write("> ", "");
      if (tag === "code" && !pre) write("`", "");
      if (tag === "strong" || tag === "b") write("**", "");
      if (entry.href) write("[", "");
      if (tag === "img" && attrs.alt) write("[" + attrs.alt + "]");
      if (tag === "table") tableRow = 0;
      if (tag === "tr") {
        br(1);
        cells = 0;
      }
      if (tag === "th" || tag === "td") {
        cells++;
        write("| ", " ");
      }
    },
    ontext(text) {
      if (stack.at(-1)?.title) title += text;
      if (muted) return;
      write(pre || (text.includes("\n\n") && text.trim()) ? text : text.replace(/\s+/g, " "));
    },
    onclosetag(tag) {
      const entry = stack.pop();
      if (!entry) return;
      if (entry.muted) {
        muted--;
        return;
      }
      if (muted) return;
      if (entry.href) write("](" + entry.href + ")", " (" + entry.href + ")");
      if (tag === "code" && !pre) write("`", "");
      if (tag === "strong" || tag === "b") write("**", "");
      if (entry.verbatim) {
        pre--;
        write("\n```", "");
      }
      if (tag === "tr") {
        write("|", "");
        if (!tableRow++) write("\n" + "| --- ".repeat(cells) + "|", "");
      }
      if (blocks.has(tag) || heading.test(tag)) br();
    },
  });
  parser.end(lightweight(source));
  const clean = (v: string) =>
    v
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  return {
    title: title.trim().slice(0, 250),
    markdown: clean(md),
    text: clean(txt),
    warnings: [...warnings],
  };
}

// Rebuild a static view, without scripts, forms, nested frames, automatic navigation or
// external images. This markup is only consumed inside an opaque sandbox.
const elements = new Set(
  "html body main article section aside div header footer nav p blockquote h1 h2 h3 h4 h5 h6 address span small strong b i em u s del ins mark sub sup time pre code kbd samp var abbr a ul ol li dl dt dd hr br details summary figure figcaption img table thead tbody tfoot tr th td caption colgroup col button style".split(
    " ",
  ),
);
const allowed = new Set(
  "lang dir align class id title style alt width height colspan rowspan open start value".split(" "),
);
export function staticView(source: string) {
  const frames: string[] = [];
  const stack: { omit: boolean; tag: string }[] = [];
  let skipDepth = 0;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (stack.length >= 256 || frames.length > 150000) throw tooLarge();
      const omit = ["script", "noscript", "template", "object", "iframe", "svg", "dialog", "title"].includes(
        tag,
      );
      if (omit) skipDepth++;
      stack.push({ omit, tag });
      if (skipDepth || !elements.has(tag)) return;
      frames.push("<" + tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "href" && tag === "a" && link(v))
          frames.push(' href="' + escapeHtml(link(v)) + '" target="_blank" rel="noopener noreferrer"');
        else if (
          k === "src" &&
          tag === "img" &&
          /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(v) &&
          !/["<>]/.test(v)
        )
          frames.push(' src="', v, '"');
        else if (k === "href" && tag === "a" && v.startsWith("#"))
          frames.push(' href="' + escapeHtml(v) + '"');
        else if (allowed.has(k)) frames.push(" " + k + '="' + escapeHtml(v) + '"');
      }
      frames.push(">");
    },
    onclosetag(tag) {
      const item = stack.pop();
      if (item?.omit) {
        skipDepth--;
        return;
      }
      if (!skipDepth && elements.has(tag) && !["img", "hr", "br", "col"].includes(tag))
        frames.push("</" + tag + ">");
    },
    ontext(t) {
      if (skipDepth) return;
      frames.push(stack.at(-1)?.tag === "style" ? t.replace(/</g, "\\3c ") : escapeHtml(t));
    },
  });
  parser.end(source);
  return frames;
}

async function extractOffice(item: Source, bytes: Uint8Array) {
  if (/\.pdf$/i.test(item.name)) {
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes, { disableFontFace: true, useSystemFonts: false });
    try {
      if (pdf.numPages > 150) throw tooLarge();
      let result = "";
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const text = await page.getTextContent();
        result +=
          text.items.map((part) => ("str" in part ? part.str + (part.hasEOL ? "\n" : "") : "")).join("") +
          "\n\n";
        page.cleanup();
        if (result.length > 2 * MIB) throw tooLarge();
      }
      return result.trim();
    } finally {
      await pdf.loadingTask.destroy();
    }
  }
  const { unzipSync } = await import("fflate");
  let found = false;
  const data = unzipSync(bytes, {
    filter: (file) => {
      if (found || file.name !== "word/document.xml" || file.originalSize > 4 * MIB) return false;
      found = true;
      return true;
    },
  })["word/document.xml"];
  if (!data || data.length > 4 * MIB) throw invalid();
  let text = "",
    collect = false;
  new Parser(
    {
      onopentag(t) {
        if (t === "w:t") collect = true;
        if (t === "w:tab") text += "\t";
      },
      ontext(v) {
        if (collect) text += v;
      },
      onclosetag(t) {
        if (t === "w:t") collect = false;
        if (t === "w:p" || t === "w:br") text += "\n";
      },
    },
    { xmlMode: true },
  ).end(new TextDecoder().decode(data));
  return text.trim();
}
export async function readDocument(s: Storage, item: Source) {
  const obj = await sourceBytes(s, item);
  try {
    let data;
    if (isHtml(item.name)) data = extractHtml(await obj.text());
    else {
      const text = office(item.name)
        ? await extractOffice(item, new Uint8Array(await obj.arrayBuffer()))
        : await obj.text();
      if (text.length > 2 * MIB) throw tooLarge();
      if (text.includes("\0")) throw invalid();
      data = { text, markdown: text, title: item.name, warnings: [] as string[] };
    }
    if (!data.text.trim()) data.warnings.push("no-text");
    const outline: { title: string; level: number; offset: number }[] = [];
    let code = false;
    for (const m of data.markdown.matchAll(/^(```|#{1,6} )([^\n]*)/gm)) {
      if (m[1] === "```") {
        code = !code;
        continue;
      }
      if (!code && outline.length < 500)
        outline.push({ title: m[2].slice(0, 240), level: m[1].trim().length, offset: m.index });
    }
    return { ...data, title: data.title || outline[0]?.title || item.name, outline };
  } catch (e) {
    if (e instanceof StorageError) throw e;
    throw invalid();
  }
}
export type DocumentData = Awaited<ReturnType<typeof readDocument>>;
export function section(doc: DocumentData, index?: number) {
  if (index === undefined) return doc.markdown;
  const part = doc.outline[index];
  if (!part) throw new StorageError(400, "bad_section", "章节不存在。");
  return doc.markdown.slice(
    part.offset,
    doc.outline.slice(index + 1).find((next) => next.level <= part.level)?.offset,
  );
}

// Only cache the small text representation of large, explicitly public files.
// The caller has already checked the current share and version. Check R2 even
// on hits so that an out-of-band replacement never serves a stale snapshot.
export async function sharedDocument(s: Storage, file: import("./shareAccess").Row) {
  if (file.member_id || file.password_hash || !file.allow_download || file.size < 256 * 1024)
    return readDocument(s, file);
  const now = Math.floor(Date.now() / 1000);
  const cached = await s.db
    .prepare("SELECT payload FROM reader_cache WHERE share_id=? AND object_key=? AND etag=? AND expires_at>?")
    .bind(file.id, file.object_key, file.etag, now)
    .first<string>("payload");
  if (cached) {
    const obj = await s.head(file.object_key);
    if (!obj || obj.etag !== file.etag || obj.size !== file.size)
      throw new StorageError(404, "not_found", "文件不可用。");
    return JSON.parse(cached) as DocumentData;
  }
  const doc = await readDocument(s, file);
  if (doc.markdown.length + doc.text.length <= 128 * 1024) {
    const payload = JSON.stringify(doc);
    if (new TextEncoder().encode(payload).length <= 128 * 1024)
      await s.db
        .prepare(
          `INSERT OR REPLACE INTO reader_cache(share_id,object_key,etag,expires_at,payload)
      SELECT id,object_key,?,?,? FROM shares JOIN share_options ON share_id=id
      WHERE id=? AND status='active' AND password_hash IS NULL AND allow_download=1 AND object_key=?`,
        )
        .bind(file.etag, Math.min(now + 3600, file.expires_at ?? Infinity), payload, file.id, file.object_key)
        .run()
        .catch(() => undefined);
  }
  return doc;
}
