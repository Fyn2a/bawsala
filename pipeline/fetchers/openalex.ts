import { eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { ksaInstitutions } from "../../src/db/schema";
import type * as dbSchema from "../../src/db/schema";
import institutionsJson from "../../src/db/seed-data/institutions.json";
import { institutionSeedListSchema, type KsaInstitutionSlug } from "../../src/lib/types";
import { isoDateDaysAgo } from "../lib/dates";
import { fetchWithRetry, sleep, type FetchWithRetryOptions } from "../lib/http";
import { cleanText, extractCodeUrls, normalizeDoi, reconstructAbstract } from "../lib/normalize";
import { parseValid, rawPaperSchema, type FetcherDeps, type RawPaper } from "../lib/types";

const API_URL = "https://api.openalex.org";
const DEFAULT_DAYS = 14;
const DEFAULT_MAX_WORKS = 1_000;
const PAGE_SIZE = 100;
const REQUEST_DELAY_MS = 200;
const TIMEOUT_MS = 30_000;

const SLUG_BY_ROR = new Map<string, KsaInstitutionSlug>(
  institutionSeedListSchema.parse(institutionsJson).map(({ rorId, slug }) => [shortId(rorId), slug]),
);

// Full work records are about 30 KB each; this keeps only what is mapped below.
const SELECTED_FIELDS = [
  "id",
  "doi",
  "title",
  "type",
  "publication_date",
  "primary_location",
  "authorships",
  "abstract_inverted_index",
  "is_retracted",
].join(",");

const workSchema = z.object({
  id: z.string(),
  doi: z.string().nullish(),
  title: z.string(),
  type: z.string(),
  publication_date: z.string(),
  is_retracted: z.boolean().nullish(),
  abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullish(),
  primary_location: z
    .object({
      landing_page_url: z.string().nullish(),
      raw_source_name: z.string().nullish(),
      source: z.object({ display_name: z.string().nullish() }).nullish(),
    })
    .nullish(),
  authorships: z.array(
    z.object({
      author: z.object({ display_name: z.string().nullish() }).nullish(),
      raw_author_name: z.string().nullish(),
      institutions: z.array(
        z.object({
          id: z.string().nullish(),
          ror: z.string().nullish(),
          display_name: z.string().nullish(),
        }),
      ),
    }),
  ),
});

type Work = z.infer<typeof workSchema>;

const worksPageSchema = z.object({
  meta: z.object({ count: z.number(), next_cursor: z.string().nullish() }),
  results: z.array(z.unknown()),
});

/** Last path segment of an identifier URL: "https://openalex.org/I1" becomes "I1". */
function shortId(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1);
}

function openAlexUrl(path: string, params: Record<string, string> = {}): string {
  const apiKey = process.env.OPENALEX_API_KEY;
  const query = new URLSearchParams({ ...params, ...(apiKey && { api_key: apiKey }) });
  return `${API_URL}${path}${query.size > 0 ? `?${query}` : ""}`;
}

/**
 * Looks up and stores the OpenAlex ID of every tracked institution that lacks one.
 * Returns all known IDs. One failed lookup does not stop the others from being stored.
 */
export async function syncInstitutionOpenAlexIds(
  db: PgDatabase<PgQueryResultHKT, typeof dbSchema>,
  options: Omit<FetcherDeps, "now"> = {},
): Promise<Map<string, KsaInstitutionSlug>> {
  const { fetchImpl, sleepImpl = sleep } = options;
  const missing = await db.select().from(ksaInstitutions).where(isNull(ksaInstitutions.openalexId));

  const failures: string[] = [];
  for (const [index, institution] of missing.entries()) {
    if (index > 0) {
      await sleepImpl(REQUEST_DELAY_MS);
    }
    try {
      const url = openAlexUrl(`/institutions/ror:${shortId(institution.rorId)}`);
      const response = await fetchWithRetry(url, { fetchImpl, sleepImpl });
      const { id } = z.object({ id: z.string() }).parse(await response.json());
      const openalexId = z.string().regex(/^I\d+$/).parse(shortId(id));
      await db.update(ksaInstitutions).set({ openalexId }).where(eq(ksaInstitutions.id, institution.id));
    } catch (error) {
      failures.push(`${institution.slug}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`Could not resolve OpenAlex IDs for ${failures.join("; ")}`);
  }

  const institutions = await db.select().from(ksaInstitutions);
  return new Map(
    institutions.flatMap(({ openalexId, slug }) =>
      openalexId ? [[openalexId, slug as KsaInstitutionSlug] as const] : [],
    ),
  );
}

function findKsaSlugs(
  work: Work,
  slugByOpenAlexId: ReadonlyMap<string, KsaInstitutionSlug>,
): KsaInstitutionSlug[] {
  const slugs = new Set<KsaInstitutionSlug>();
  for (const { id, ror } of work.authorships.flatMap((authorship) => authorship.institutions)) {
    const slug = SLUG_BY_ROR.get(shortId(ror ?? "")) ?? slugByOpenAlexId.get(shortId(id ?? ""));
    if (slug) {
      slugs.add(slug);
    }
  }
  return [...slugs];
}

function toRawPaper(
  work: Work,
  slugByOpenAlexId: ReadonlyMap<string, KsaInstitutionSlug>,
): RawPaper {
  const doi = normalizeDoi(work.doi);
  const location = work.primary_location;
  const abstract = cleanText(reconstructAbstract(work.abstract_inverted_index)) || null;
  return {
    primarySource: "openalex",
    sourceId: shortId(work.id),
    doi,
    title: cleanText(work.title),
    abstract,
    authors: work.authorships
      .map(({ author, raw_author_name, institutions }) => {
        const affiliation = institutions[0]?.display_name;
        return {
          name: (author?.display_name || raw_author_name || "").trim(),
          ...(affiliation && { affiliation }),
        };
      })
      .filter(({ name }) => name.length > 0),
    journalOrServer: location?.source?.display_name || location?.raw_source_name || "Unknown source",
    publishedAt: work.publication_date,
    publicationStatus: work.type === "preprint" ? "preprint" : "peer_reviewed",
    publishedDoi: null,
    sourceUrl: doi ? `https://doi.org/${doi}` : location?.landing_page_url || work.id,
    codeUrls: extractCodeUrls(abstract),
    ksaInstitutionSlugs: findKsaSlugs(work, slugByOpenAlexId),
  };
}

/** Recent Life and Health Sciences works with an author at any tracked Saudi institution. */
export async function fetchOpenAlexKsaWorks(
  options: {
    days?: number;
    maxWorks?: number;
    /** Extra matching by OpenAlex ID, for affiliations that carry no ROR ID. */
    institutionIds?: ReadonlyMap<string, KsaInstitutionSlug>;
  } & FetcherDeps = {},
): Promise<RawPaper[]> {
  const {
    days = DEFAULT_DAYS,
    maxWorks = DEFAULT_MAX_WORKS,
    institutionIds = new Map<string, KsaInstitutionSlug>(),
    now = new Date(),
    fetchImpl,
    sleepImpl = sleep,
  } = options;
  const requestOptions: FetchWithRetryOptions = { fetchImpl, sleepImpl, timeoutMs: TIMEOUT_MS };
  const filter = [
    `institutions.ror:${[...SLUG_BY_ROR.keys()].join("|")}`,
    "type:article|preprint",
    "primary_topic.domain.id:1|4",
    `from_publication_date:${isoDateDaysAgo(days, now)}`,
  ].join(",");

  const works: unknown[] = [];
  let cursor: string | null | undefined = "*";
  while (cursor && works.length < maxWorks) {
    if (works.length > 0) {
      await sleepImpl(REQUEST_DELAY_MS);
    }
    const url = openAlexUrl("/works", {
      filter,
      select: SELECTED_FIELDS,
      "per-page": String(PAGE_SIZE),
      cursor,
    });
    const response = await fetchWithRetry(url, requestOptions);
    const { meta, results } = worksPageSchema.parse(await response.json());
    works.push(...results);
    cursor = results.length > 0 ? meta.next_cursor : null;
    if (cursor && works.length >= maxWorks && meta.count > maxWorks) {
      console.warn(`[openalex] Stopped at maxWorks=${maxWorks} of ${meta.count} matching works`);
    }
  }

  const papers = parseValid(workSchema, works.slice(0, maxWorks), "openalex")
    .filter((work) => !work.is_retracted)
    .map((work) => toRawPaper(work, institutionIds));
  return parseValid(rawPaperSchema, papers, "openalex");
}
