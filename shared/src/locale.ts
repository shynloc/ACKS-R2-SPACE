export function preferredLanguage(cookie = "", browser = "") {
  const selected = /(?:^|;\s*)acks_lang=(en|zh)(?:;|$)/.exec(cookie)?.[1];
  return selected ?? (/^en\b/i.test(browser) ? "en" : "zh");
}
