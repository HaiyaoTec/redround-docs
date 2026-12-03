import docs from "../../docs.json" with { type: "json" };

const ORIGIN = "https://redround.com";
const BASE_PATH = "/docs";

function* pages(node) {
  if (Array.isArray(node)) {
    for (const entry of node) yield* pages(entry);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "pages") {
        for (const entry of value) {
          if (typeof entry === "string") yield entry;
          else yield* pages(entry);
        }
      } else if (value && typeof value === "object") {
        yield* pages(value);
      }
    }
  }
}

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&#39;");
}

// Navigation is the single source of language membership; absent translations are never inferred.
export function languagePages(config) {
  const groups = new Map();
  const entries = new Map();
  for (const { language, ...navigation } of config.navigation.languages) {
    const prefix = language === "en" ? "" : `${language.toLowerCase()}/`;
    for (const slug of new Set(pages(navigation))) {
      if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(slug) || slug.endsWith("/") ||
          slug.split("/").some((part) => !part || part === "." || part === "..")) {
        throw new Error(`Invalid documentation page: ${slug}`);
      }
      if (prefix && !slug.startsWith(prefix)) {
        throw new Error(`Page outside its documentation language: ${slug}`);
      }
      const relative = prefix ? slug.slice(prefix.length) : slug;
      const key = relative.replace(/(^|\/)index$/, "").replace(/\/$/, "");
      const path = `${BASE_PATH}${prefix ? `/${language.toLowerCase()}` : ""}${key ? `/${key}` : ""}`;
      if (entries.has(path)) throw new Error(`Duplicate documentation canonical: ${path}`);
      const group = groups.get(key) ?? new Map();
      group.set(language, `${ORIGIN}${path}`);
      groups.set(key, group);
      entries.set(path, { language, key });
    }
  }
  return new Map([...entries].map(([path, entry]) => {
    const group = groups.get(entry.key);
    const alternates = [...group].map(([language, href]) => ({ language, href }));
    if (group.has("en")) alternates.push({ language: "x-default", href: group.get("en") });
    return [path, { language: entry.language, alternates }];
  }));
}

export const documentationPages = languagePages(docs);

export function alternateHtml(metadata) {
  return metadata.alternates.map(({ language, href }) =>
    `<link rel="alternate" hreflang="${escapeHtml(language)}" href="${escapeHtml(href)}">`
  ).join("");
}
