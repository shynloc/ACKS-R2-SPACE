import { tr } from "../i18n";
/** A leading dot alone does not introduce an extension. */
export function splitName(name: string, folder = false) {
  const dot = name.lastIndexOf(".");
  return folder || dot <= 0 || dot === name.length - 1
    ? { stem: name, extension: "" }
    : { stem: name.slice(0, dot), extension: name.slice(dot) };
}

export function renameTo(original: string, folder: boolean, input: string, editedExtension?: string) {
  const stem = input.trim();
  if (!stem || stem === "." || stem === ".." || /[\\/]/.test(stem))
    throw new Error(tr("请输入有效的名称。", "Enter a valid name."));
  if (folder) return stem;
  const current = splitName(original);
  if (editedExtension !== undefined) {
    const ext = editedExtension.trim().replace(/^\./, "");
    if (/[.\\/\s]/.test(ext))
      throw new Error(
        tr("扩展名不能包含空格、点或斜线。", "Extensions cannot contain spaces, dots or slashes."),
      );
    return ext ? stem + "." + ext : stem;
  }
  // Accept a pasted full filename, but never strip a dot from an unchanged multi-dot stem.
  if (
    current.extension &&
    stem !== current.stem &&
    stem.length > current.extension.length &&
    stem.toLowerCase().endsWith(current.extension.toLowerCase())
  ) {
    return stem.slice(0, -current.extension.length) + current.extension;
  }
  return stem + current.extension;
}
