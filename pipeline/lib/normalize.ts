const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  hellip: "\u2026",
  alpha: "\u03b1",
  beta: "\u03b2",
  gamma: "\u03b3",
  delta: "\u03b4",
  mu: "\u03bc",
  micro: "\u00b5",
  deg: "\u00b0",
  plusmn: "\u00b1",
  times: "\u00d7",
  le: "\u2264",
  ge: "\u2265",
};

/** Decodes numeric entities and the common named ones; unknown entities are left untouched. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, decimal, name) => {
    if (name) {
      return NAMED_ENTITIES[name] ?? match;
    }
    const codePoint = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
    return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
  });
}

// Upstream JSON mixes markup with bare "<" signs ("p<0.05 and n>30"), so only known tags count.
const KNOWN_TAG =
  /<\/?(?:(?:jats|mml):[a-z-]+|i|b|em|strong|sub|sup|u|sc|scp|p|br|span|div|a|title|h[1-6]|ul|ol|li|italic|bold|math)(?:\s[^<>]*)?\/?>/gi;
const BLOCK_TAG = /^<\/?(?:(?:jats:)?(?:p|title|sec)|br|div|h[1-6]|ul|ol|li)\b/i;

/** Plain text from an HTML-flavoured string: tags removed, entities decoded, spaces collapsed. */
export function cleanText(raw: string | null | undefined): string {
  if (!raw) {
    return "";
  }
  // Block tags separate words; inline tags such as <sub> sit inside them (CO<sub>2</sub>).
  const withoutTags = raw.replace(KNOWN_TAG, (tag) => (BLOCK_TAG.test(tag) ? " " : ""));
  return decodeEntities(withoutTags).replace(/\s+/g, " ").trim();
}

/** Lowercase bare DOI ("10.1234/abc"), or null when the input is empty or not a DOI. */
export function normalizeDoi(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const doi = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.|www\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "");
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : null;
}

/** Comparison key for titles. Not for display. */
export function normalizeTitle(raw: string): string {
  return cleanText(raw)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// The lookbehind rejects other hosts that end the same way, such as gist.github.com.
const CODE_URL_PATTERN =
  /(?<![\w.-])(?:https?:\/\/)?(?:www\.)?(github\.com|gitlab\.com|huggingface\.co|zenodo\.org)\/([\w./-]+)/gi;

// First path segments that are site pages, not repository owners.
const NON_REPO_SEGMENTS: Record<string, ReadonlySet<string>> = {
  "github.com": new Set(["about", "features", "marketplace", "orgs", "sponsors", "topics"]),
  "gitlab.com": new Set(["explore", "groups", "users"]),
  "huggingface.co": new Set(["blog", "docs", "learn", "papers", "tasks"]),
};
const HUGGING_FACE_NAMESPACES: ReadonlySet<string> = new Set(["collections", "datasets", "spaces"]);

function canonicalCodeUrl(host: string, rawPath: string): string | null {
  // The URL pattern already stops at , ; ) and ]. Only a sentence-ending dot can remain.
  const segments = rawPath
    .replace(/[./]+$/, "")
    .split("/")
    .filter(Boolean);
  const first = segments[0]?.toLowerCase();
  if (!first || NON_REPO_SEGMENTS[host]?.has(first)) {
    return null;
  }

  if (host === "zenodo.org") {
    const id = /^\d+/.exec(segments[1] ?? "")?.[0];
    return /^records?$/.test(first) && id ? `https://zenodo.org/records/${id}` : null;
  }
  if (host === "huggingface.co") {
    const isNamespaced = HUGGING_FACE_NAMESPACES.has(first);
    if (isNamespaced && segments.length < 2) {
      return null;
    }
    return `https://${host}/${segments.slice(0, isNamespaced ? 3 : 2).join("/")}`;
  }

  // GitLab allows nested groups, so its repository path runs until the "/-/" separator.
  const separator = segments.indexOf("-");
  const pathLength = host === "github.com" ? 2 : separator === -1 ? segments.length : separator;
  const repoPath = segments.slice(0, pathLength);
  const repoName = repoPath.pop()?.replace(/\.git$/i, "");
  return repoPath.length > 0 && repoName
    ? `https://${host}/${[...repoPath, repoName].join("/")}`
    : null;
}

/** Union in order of appearance, ignoring case, as these hosts do in repository paths. */
export function mergeCodeUrls(...lists: ReadonlyArray<readonly string[]>): string[] {
  const byKey = new Map<string, string>();
  for (const url of lists.flat()) {
    const key = url.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, url);
    }
  }
  return [...byKey.values()];
}

/** GitHub, GitLab, Hugging Face and Zenodo links that literally appear in the text. */
export function extractCodeUrls(text: string | null | undefined): string[] {
  if (!text) {
    return [];
  }
  const urls: string[] = [];
  // LaTeX sources escape underscores ("my\_repo").
  for (const [, host, path] of text.replaceAll("\\_", "_").matchAll(CODE_URL_PATTERN)) {
    const url = canonicalCodeUrl(host.toLowerCase(), path);
    if (url) {
      urls.push(url);
    }
  }
  return mergeCodeUrls(urls);
}

/** Rebuilds an abstract from OpenAlex's word-to-positions index. */
export function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
): string | null {
  if (!invertedIndex) {
    return null;
  }
  const words: Array<[position: number, word: string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const position of positions) {
      words.push([position, word]);
    }
  }
  words.sort((a, b) => a[0] - b[0]);
  return (
    words
      .map(([, word]) => word)
      .join(" ")
      .trim() || null
  );
}
