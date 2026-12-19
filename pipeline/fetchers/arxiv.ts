import { isoDateDaysAgo } from "../lib/dates";
import { fetchWithRetry, sleep } from "../lib/http";
import { cleanText, extractCodeUrls, normalizeDoi } from "../lib/normalize";
import { parseValid, rawPaperSchema, type FetcherDeps, type RawPaper } from "../lib/types";
import { attribute, child, children, createXmlParser, textOf } from "../lib/xml";

const API_URL = "https://export.arxiv.org/api/query";
const DEFAULT_DAYS = 2;
const DEFAULT_MAX_RESULTS = 150;
/** arXiv's terms ask for at least three seconds between requests. */
const REQUEST_DELAY_MS = 3_100;
const TIMEOUT_MS = 30_000;

const BIOTECH_TERMS = [
  "protein",
  "genomic",
  "genomics",
  '"single-cell"',
  '"drug discovery"',
  "mRNA",
  "CRISPR",
  "vaccine",
  "enzyme",
  "biologics",
  '"molecular biology"',
];

export const ARXIV_QUERIES: readonly string[] = [
  "cat:q-bio.*",
  `(cat:cs.LG OR cat:cs.AI) AND (${BIOTECH_TERMS.map((term) => `all:${term}`).join(" OR ")})`,
];

const parser = createXmlParser();

function toRawPaper(entry: unknown): RawPaper {
  // "http://arxiv.org/abs/q-bio/0601001v2" -> "q-bio/0601001"
  const arxivId = textOf(child(entry, "id"))
    .replace(/^https?:\/\/arxiv\.org\/abs\//, "")
    .replace(/v\d+$/, "");
  const abstract = cleanText(textOf(child(entry, "summary"))) || null;
  const comment = textOf(child(entry, "arxiv:comment"));
  return {
    primarySource: "arxiv",
    sourceId: arxivId,
    // Every arXiv paper has this DataCite DOI, and OpenAlex identifies arXiv papers by it, so
    // storing it is what lets the two feeds merge. <arxiv:doi> is the journal version's DOI.
    doi: normalizeDoi(`10.48550/arxiv.${arxivId}`),
    title: cleanText(textOf(child(entry, "title"))),
    abstract,
    authors: children(entry, "author")
      .map((author) => {
        const affiliation = textOf(child(author, "arxiv:affiliation"));
        return { name: textOf(child(author, "name")), ...(affiliation && { affiliation }) };
      })
      .filter(({ name }) => name.length > 0),
    journalOrServer: "arXiv",
    publishedAt: textOf(child(entry, "published")).slice(0, 10),
    publicationStatus: "preprint",
    publishedDoi: normalizeDoi(textOf(child(entry, "arxiv:doi"))),
    sourceUrl: `https://arxiv.org/abs/${arxivId}`,
    codeUrls: extractCodeUrls(`${abstract ?? ""}\n${comment}`),
    sourceCategory: attribute(child(entry, "arxiv:primary_category"), "term") ?? null,
  };
}

/** Parses an arXiv Atom feed. */
export function parseArxivFeed(xml: string): RawPaper[] {
  const feed = child(parser.parse(xml), "feed");
  if (feed === undefined) {
    throw new Error("arXiv returned an unexpected document");
  }
  const entries = children(feed, "entry");
  // arXiv reports bad queries as a 200 response holding one pseudo-entry.
  const errorEntry = entries.find((entry) => textOf(child(entry, "id")).includes("/api/errors"));
  if (errorEntry) {
    throw new Error(`arXiv query error: ${textOf(child(errorEntry, "summary"))}`);
  }
  return parseValid(rawPaperSchema, entries.map(toRawPaper), "arxiv");
}

/** Recent quantitative-biology papers plus machine-learning papers that mention biotech terms. */
export async function fetchArxiv(
  options: { days?: number; maxResults?: number } & FetcherDeps = {},
): Promise<RawPaper[]> {
  const {
    days = DEFAULT_DAYS,
    maxResults = DEFAULT_MAX_RESULTS,
    now = new Date(),
    fetchImpl,
    sleepImpl = sleep,
  } = options;
  const oldestDate = isoDateDaysAgo(days, now);
  const papersById = new Map<string, RawPaper>();

  for (const [index, query] of ARXIV_QUERIES.entries()) {
    if (index > 0) {
      await sleepImpl(REQUEST_DELAY_MS);
    }
    const params = new URLSearchParams({
      search_query: query,
      sortBy: "submittedDate",
      sortOrder: "descending",
      max_results: String(maxResults),
    });
    const response = await fetchWithRetry(`${API_URL}?${params}`, {
      fetchImpl,
      sleepImpl,
      timeoutMs: TIMEOUT_MS,
      // Retries count as requests, so they respect the same minimum spacing.
      baseDelayMs: REQUEST_DELAY_MS,
    });
    const papers = parseArxivFeed(await response.text());
    const recent = papers.filter((paper) => paper.publishedAt >= oldestDate);
    if (recent.length >= maxResults) {
      console.warn(`[arxiv] Query ${index + 1} hit maxResults=${maxResults}; older papers in the window were cut`);
    }
    for (const paper of recent) {
      papersById.set(paper.sourceId, paper);
    }
  }
  return [...papersById.values()];
}
