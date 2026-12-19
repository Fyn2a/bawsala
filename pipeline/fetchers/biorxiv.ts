import { z } from "zod";

import { isoDateDaysAgo, toIsoDate } from "../lib/dates";
import { fetchWithRetry, sleep } from "../lib/http";
import { cleanText, extractCodeUrls, normalizeDoi } from "../lib/normalize";
import {
  parseValid,
  rawPaperSchema,
  type FetcherDeps,
  type RawPaper,
  type ReportIncomplete,
} from "../lib/types";

export type PreprintServer = "biorxiv" | "medrxiv";

const PAGE_SIZE = 30;
const DEFAULT_DAYS = 2;
/** A safety stop, not a quota: two days hold 20 to 35 pages, so this allows about a week. */
const DEFAULT_MAX_PAGES = 100;
const REQUEST_DELAY_MS = 750;
const TIMEOUT_MS = 30_000;
const SERVER_NAMES: Record<PreprintServer, string> = { biorxiv: "bioRxiv", medrxiv: "medRxiv" };

const pageSchema = z.object({
  messages: z.array(z.object({ total: z.coerce.number().optional() })).optional(),
  collection: z.array(z.unknown()),
});

const itemSchema = z.object({
  doi: z.string(),
  title: z.string(),
  authors: z.string().nullish(),
  date: z.string(),
  version: z.coerce.number(),
  type: z.string().nullish(),
  category: z.string().nullish(),
  abstract: z.string().nullish(),
  published: z.string().nullish(),
});

type PreprintItem = z.infer<typeof itemSchema>;

/** "Doe, J. A.; Roe, B." becomes ["J. A. Doe", "B. Roe"]. Group names have no comma. */
function parseAuthors(authors: string | null | undefined): RawPaper["authors"] {
  return cleanText(authors)
    .split(";")
    .map((entry) => {
      const [family, ...given] = entry.split(",").map((part) => part.trim());
      return { name: [given.join(", "), family].filter(Boolean).join(" ") };
    })
    .filter(({ name }) => name.length > 0);
}

function toRawPaper(server: PreprintServer, item: PreprintItem): RawPaper {
  const doi = normalizeDoi(item.doi);
  const abstract = cleanText(item.abstract) || null;
  return {
    primarySource: server,
    sourceId: doi ?? item.doi,
    doi,
    title: cleanText(item.title),
    abstract,
    authors: parseAuthors(item.authors),
    journalOrServer: SERVER_NAMES[server],
    publishedAt: item.date,
    publicationStatus: "preprint",
    publishedDoi: item.published && item.published !== "NA" ? normalizeDoi(item.published) : null,
    sourceUrl: `https://www.${server}.org/content/${doi ?? item.doi}v${item.version}`,
    codeUrls: extractCodeUrls(abstract),
    sourceCategory: item.category ?? null,
    publicationTypes: item.type ? [item.type] : [],
  };
}

/** Preprints posted or revised in the window, newest version only. */
export async function fetchBiorxivFamily(
  server: PreprintServer,
  options: {
    days?: number;
    maxPages?: number;
    onIncomplete?: ReportIncomplete;
  } & FetcherDeps = {},
): Promise<RawPaper[]> {
  const {
    days = DEFAULT_DAYS,
    maxPages = DEFAULT_MAX_PAGES,
    onIncomplete = console.warn,
    now = new Date(),
    fetchImpl,
    sleepImpl = sleep,
  } = options;
  const range = `${isoDateDaysAgo(days, now)}/${toIsoDate(now)}`;

  const items: unknown[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0) {
      await sleepImpl(REQUEST_DELAY_MS);
    }
    const url = `https://api.${server}.org/details/${server}/${range}/${page * PAGE_SIZE}/json`;
    const response = await fetchWithRetry(url, { fetchImpl, sleepImpl, timeoutMs: TIMEOUT_MS });
    const { messages, collection } = pageSchema.parse(await response.json());
    items.push(...collection);

    if (collection.length < PAGE_SIZE) {
      break;
    }
    const total = messages?.[0]?.total ?? 0;
    if (page === maxPages - 1 && total > items.length) {
      // The API returns the oldest records first, so the newest ones are missing.
      onIncomplete(`Stopped at maxPages=${maxPages}: read ${items.length} of ${total} records`);
    }
  }

  const latestByDoi = new Map<string, PreprintItem>();
  for (const item of parseValid(itemSchema, items, server)) {
    const key = normalizeDoi(item.doi) ?? item.doi;
    const seen = latestByDoi.get(key);
    if (!seen || item.version > seen.version) {
      latestByDoi.set(key, item);
    }
  }
  const papers = [...latestByDoi.values()].map((item) => toRawPaper(server, item));
  return parseValid(rawPaperSchema, papers, server);
}
