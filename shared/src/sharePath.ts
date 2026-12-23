// A path is always relative to the instance's document prefix. Decode exactly once:
// a literal "%2F" in a filename is valid, an encoded slash in a segment isn't.
export function decodeSharePath(encoded: string): string | null {
  try {
    const parts = encoded.replace(/\/$/, "").split("/").map(decodeURIComponent);
    if (
      parts.some(
        (part) => !part.trim() || part === "." || part === ".." || /[\\/\x00-\x1f\x7f]|\p{Cs}/u.test(part),
      )
    )
      return null;
    return parts.join("/");
  } catch {
    return null;
  }
}

export function encodeSharePath(relative: string) {
  return relative.split("/").map(encodeURIComponent).join("/");
}

// Format the path of a canonical share link once. Keep query strings and
// fragments intact. The original encoded URL remains the href and QR payload.
function formatShareUrl(url: string, copy: boolean) {
  const match = /^((?:https?:\/\/[^/?#]+)?\/s\/)([^?#]*)(.*)$/i.exec(url);
  if (!match) return url;
  const [, base, path, suffix] = match;
  try {
    const text = path
      .split("/")
      .map((part) => {
        const name = decodeURIComponent(part);
        // Decoded delimiters would change the resource after a paste. A literal
        // percent must also survive filenames like "report%2Cfinal.pdf".
        return copy ? name.replace(/[%?#/\\<>]/g, encodeURIComponent) : name;
      })
      .join("/");
    return base + (copy ? text.replace(/ +$/, encodeURIComponent) : text) + suffix;
  } catch {
    return url;
  }
}

export function displayShareUrl(url: string) {
  return formatShareUrl(url, false);
}

export function readableShareUrl(url: string) {
  return formatShareUrl(url, true);
}
