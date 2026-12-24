import type { ApproachType, KsaInstitutionSlug, PaperAuthor, Pillar, PrimarySource, PublicationStatus } from "./types";
import { APPROACH_TYPES, KSA_INSTITUTION_SLUGS, PILLARS, PUBLICATION_STATUSES } from "./vocabulary";

/**
 * URL search-parameter parsing and building, plus small display helpers.
 * Every parser is total: malformed input falls back to the default instead of throwing,
 * because these values come straight from user-editable URLs.
 */

export const PILLAR_LABELS: Record<Pillar, string> = {
  genomics: "Genomics",
  biomanufacturing: "Biomanufacturing",
  vaccines: "Vaccines",
  desert_agbio: "Desert AgBio",
};

export const APPROACH_LABELS: Record<ApproachType, string> = {
  wet_lab: "Wet-lab",
  computational_ai: "Computational / AI",
  hybrid: "Hybrid",
};

export const PUBLICATION_STATUS_LABELS: Record<PublicationStatus, string> = {
  peer_reviewed: "Peer-reviewed",
  preprint: "Preprint",
};

export const SOURCE_LABELS: Record<PrimarySource, string> = {
  biorxiv: "bioRxiv",
  medrxiv: "medRxiv",
  pubmed: "PubMed",
  arxiv: "arXiv",
  openalex: "OpenAlex",
};

export const SEARCH_QUERY_MAX_LENGTH = 200;

export const KSA_SCOPES = ["biotech", "all"] as const;
export const KSA_RANGES = ["30d", "90d", "all"] as const;
export type KsaScope = (typeof KSA_SCOPES)[number];
export type KsaRange = (typeof KSA_RANGES)[number];

/** The shape Next.js passes as `searchParams` to a page. */
export type RawSearchParams = Record<string, string | string[] | undefined>;

export type RadarParams = {
  /** A real calendar date as YYYY-MM-DD. */
  date?: string;
  window?: "7d";
  pillar?: Pillar;
  approach?: ApproachType;
  status?: PublicationStatus;
  code: boolean;
  q?: string;
};

export type KsaParams = {
  institution?: KsaInstitutionSlug;
  scope: KsaScope;
  pillar?: Pillar;
  status?: PublicationStatus;
  range: KsaRange;
  q?: string;
  page: number;
};

export const KSA_DEFAULTS = { scope: "biotech", range: "30d", page: 1 } as const satisfies Partial<KsaParams>;

/** The first value of a parameter; repeated keys (`?a=1&a=2`) keep the first. */
function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined): T | undefined {
  return value !== undefined && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/**
 * Accepts only YYYY-MM-DD strings that name a real date, so 2026-02-30 is rejected. Year 0000 is
 * too: JavaScript allows it, but Postgres raises an error.
 */
export function parseIsoDate(value: string | undefined): string | undefined {
  if (value === undefined || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value ? undefined : value;
}

/** Trims and caps the query at SEARCH_QUERY_MAX_LENGTH characters; blank means no search. */
export function parseSearchQuery(value: string | undefined): string | undefined {
  // Postgres text cannot hold a null character, and a query containing one raises an error.
  const trimmed = value?.replaceAll("\0", "").trim();
  if (!trimmed) {
    return undefined;
  }
  // Array.from counts code points, so the cap never splits a surrogate pair.
  const chars = Array.from(trimmed);
  return chars.length > SEARCH_QUERY_MAX_LENGTH ? chars.slice(0, SEARCH_QUERY_MAX_LENGTH).join("").trimEnd() : trimmed;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function parseCodeFlag(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

/** Positive integers only, written in plain decimal digits; anything else is page 1. */
function parsePage(value: string | undefined): number {
  if (value === undefined || !/^\d{1,6}$/.test(value)) {
    return KSA_DEFAULTS.page;
  }
  const page = Number(value);
  return page >= 1 ? page : KSA_DEFAULTS.page;
}

export function parseRadarParams(raw: RawSearchParams): RadarParams {
  return {
    date: parseIsoDate(first(raw.date)),
    window: oneOf(["7d"], first(raw.window)),
    pillar: oneOf(PILLARS, first(raw.pillar)),
    approach: oneOf(APPROACH_TYPES, first(raw.approach)),
    status: oneOf(PUBLICATION_STATUSES, first(raw.status)),
    code: parseCodeFlag(first(raw.code)),
    q: parseSearchQuery(first(raw.q)),
  };
}

export function parseKsaParams(raw: RawSearchParams): KsaParams {
  return {
    institution: oneOf(KSA_INSTITUTION_SLUGS, first(raw.institution)),
    scope: oneOf(KSA_SCOPES, first(raw.scope)) ?? KSA_DEFAULTS.scope,
    pillar: oneOf(PILLARS, first(raw.pillar)),
    status: oneOf(PUBLICATION_STATUSES, first(raw.status)),
    range: oneOf(KSA_RANGES, first(raw.range)) ?? KSA_DEFAULTS.range,
    q: parseSearchQuery(first(raw.q)),
    page: parsePage(first(raw.page)),
  };
}

/** True when any filter or search narrows the edition, which shows "Showing X of Y". */
export function hasActiveRadarFilters(params: RadarParams): boolean {
  return Boolean(params.pillar || params.approach || params.status || params.code || params.q);
}

export type HrefValue = string | number | boolean | null | undefined;

/**
 * Builds `basePath?key=value...` in the order the keys are given. Leaves out values that are
 * undefined, null, empty, false, or equal to the matching entry in `defaults`. `true` is written
 * as `1`. Returns the bare path when nothing is left.
 */
export function buildHref(
  basePath: string,
  params: Record<string, HrefValue>,
  defaults: Record<string, HrefValue> = {},
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === false || value === "" || value === defaults[key]) {
      continue;
    }
    search.set(key, value === true ? "1" : String(value));
  }
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function radarHref(params: Partial<RadarParams>): string {
  const { date, window, pillar, approach, status, code, q } = params;
  // The 7-day window ignores the date, so a link never carries both.
  return buildHref("/", { date: window ? undefined : date, window, pillar, approach, status, code, q });
}

export function ksaHref(params: Partial<KsaParams>): string {
  const { institution, scope, pillar, status, range, q, page } = params;
  return buildHref("/ksa-tracker", { institution, scope, pillar, status, range, q, page }, KSA_DEFAULTS);
}

const CODE_HOSTS: ReadonlyArray<readonly [host: string, label: string]> = [
  ["github.com", "GitHub"],
  ["gitlab.com", "GitLab"],
  ["huggingface.co", "HuggingFace"],
  ["zenodo.org", "Zenodo"],
];

/** Names the host of a code link, matching subdomains too (`www.github.com`). */
export function codeHostLabel(url: string): string {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return "Code";
  }
  const match = CODE_HOSTS.find(([host]) => hostname === host || hostname.endsWith(`.${host}`));
  return match ? match[1] : "Code";
}

/** "First Author et al." (with a no-break space inside "et al.") for several authors, the name alone for one, null for none. */
export function formatAuthorByline(authors: readonly PaperAuthor[]): string | null {
  const firstAuthor = authors.find((author) => author.name.trim() !== "");
  if (!firstAuthor) {
    return null;
  }
  const name = firstAuthor.name.trim();
  return authors.length > 1 ? `${name} et\u00a0al.` : name;
}

const DISPLAY_DATE_FORMATS = {
  long: new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }),
  short: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
};

/** "December 19, 2026", or "Dec 19, 2026" when short. The date is never shifted by a time zone. */
export function formatDisplayDate(isoDate: string, style: "long" | "short" = "long"): string {
  return DISPLAY_DATE_FORMATS[style].format(new Date(`${isoDate}T00:00:00Z`));
}

const SHORT_TITLE_MAX_LENGTH = 60;

/** A tooltip-sized title, cut at the subtitle or a word boundary. Never used for a headline. */
export function shortTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= SHORT_TITLE_MAX_LENGTH) {
    return trimmed;
  }
  const beforeSubtitle = trimmed.split(": ")[0];
  if (beforeSubtitle.length <= SHORT_TITLE_MAX_LENGTH) {
    return beforeSubtitle;
  }
  return `${trimmed.slice(0, SHORT_TITLE_MAX_LENGTH + 1).replace(/\s+\S*$/, "")}\u2026`;
}

/** The masthead line, such as "8 papers. 3 from tracked Saudi institutions, 1 with public code." */
export function formatEditionSummary(total: number, ksa: number, code: number): string {
  const papers = `${total} ${total === 1 ? "paper" : "papers"}.`;
  return total === 0
    ? papers
    : `${papers} ${ksa || "None"} from tracked Saudi institutions, ${code || "none"} with public code.`;
}

/** A doi.org link. DOIs may contain characters such as `#` or `<` that must be escaped in a URL. */
export function doiUrl(doi: string): string {
  return `https://doi.org/${encodeURIComponent(doi).replaceAll("%2F", "/")}`;
}

/** Whether a filter or search narrows the tracker. Scope and timeframe are views, not filters. */
export function hasActiveKsaFilters(params: KsaParams): boolean {
  return Boolean(params.institution || params.pillar || params.status || params.q);
}
