import { randomUUID } from "node:crypto";

import type { papers } from "../src/db/schema";
import type { KsaInstitutionSlug, PipelineRunType } from "../src/lib/types";
import { shiftIsoDate } from "./lib/dates";
import { mergeCodeUrls, normalizeTitle } from "./lib/normalize";
import type { RawPaper } from "./lib/types";

/** Titles only identify a paper if both copies appeared within this many days of each other. */
export const TITLE_MATCH_WINDOW_DAYS = 90;
/** Shorter titles ("Abstract Supplement: Drug Development") are reused by unrelated papers. */
const MIN_TITLE_WORDS = 5;

type PaperRow = typeof papers.$inferSelect;
export type StoredPaper = Omit<PaperRow, "searchVector" | "ingestedAt">;

/** The only columns a merge may change. */
export type PaperPatch = Partial<
  Pick<
    StoredPaper,
    | "doi"
    | "abstract"
    | "publishedDoi"
    | "publicationStatus"
    | "codeUrls"
    | "inDailyRadar"
    | "inKsaTracker"
  >
>;

export type UpsertPlan = {
  inserts: StoredPaper[];
  updates: Array<{ id: string; patch: PaperPatch }>;
  links: Array<{ paperId: string; slug: KsaInstitutionSlug }>;
  newCount: number;
  mergedCount: number;
};

/** A title usable as a fallback key, or null when it is too short to identify a paper. */
export function titleKey(title: string): string | null {
  const key = normalizeTitle(title);
  return key.split(" ").length >= MIN_TITLE_WORDS ? key : null;
}

/** Lookup over stored papers plus those added earlier in the same batch. */
class PaperIndex {
  private readonly byDoi = new Map<string, StoredPaper>();
  private readonly byPublishedDoi = new Map<string, StoredPaper>();
  private readonly bySourceId = new Map<string, StoredPaper>();
  private readonly byTitle = new Map<string, Set<StoredPaper>>();

  /** Safe to repeat for a paper whose DOIs were backfilled. The first paper keeps each key. */
  add(paper: StoredPaper): void {
    const sourceKey = `${paper.primarySource}:${paper.sourceId}`;
    if (paper.doi && !this.byDoi.has(paper.doi)) {
      this.byDoi.set(paper.doi, paper);
    }
    if (paper.publishedDoi && !this.byPublishedDoi.has(paper.publishedDoi)) {
      this.byPublishedDoi.set(paper.publishedDoi, paper);
    }
    if (!this.bySourceId.has(sourceKey)) {
      this.bySourceId.set(sourceKey, paper);
    }
    const key = titleKey(paper.title);
    if (key) {
      this.byTitle.set(key, (this.byTitle.get(key) ?? new Set()).add(paper));
    }
  }

  find(incoming: RawPaper): StoredPaper | undefined {
    return (
      (incoming.doi ? this.byDoi.get(incoming.doi) : undefined) ??
      this.bySourceId.get(`${incoming.primarySource}:${incoming.sourceId}`) ??
      // A journal article and its preprint have different DOIs, linked only by publishedDoi.
      (incoming.doi ? this.byPublishedDoi.get(incoming.doi) : undefined) ??
      (incoming.publishedDoi ? this.byDoi.get(incoming.publishedDoi) : undefined) ??
      this.findByTitle(incoming)
    );
  }

  private findByTitle(incoming: RawPaper): StoredPaper | undefined {
    const key = titleKey(incoming.title);
    if (!key) {
      return undefined;
    }
    const earliest = shiftIsoDate(incoming.publishedAt, -TITLE_MATCH_WINDOW_DAYS);
    const latest = shiftIsoDate(incoming.publishedAt, TITLE_MATCH_WINDOW_DAYS);
    return [...(this.byTitle.get(key) ?? [])].find(
      (paper) =>
        // Two different DOIs mean two different records, however similar the titles are.
        (!incoming.doi || !paper.doi) &&
        paper.publishedAt >= earliest &&
        paper.publishedAt <= latest,
    );
  }
}

function belongsToKsaTracker(incoming: RawPaper, feed: PipelineRunType): boolean {
  return feed === "ksa_tracker" || (incoming.ksaInstitutionSlugs ?? []).length > 0;
}

function toStoredPaper(incoming: RawPaper, feed: PipelineRunType): StoredPaper {
  return {
    id: randomUUID(),
    doi: incoming.doi,
    primarySource: incoming.primarySource,
    sourceId: incoming.sourceId,
    title: incoming.title,
    abstract: incoming.abstract,
    authors: incoming.authors,
    journalOrServer: incoming.journalOrServer,
    publishedAt: incoming.publishedAt,
    publicationStatus: incoming.publicationStatus,
    publishedDoi: incoming.publishedDoi,
    sourceUrl: incoming.sourceUrl,
    codeUrls: mergeCodeUrls(incoming.codeUrls),
    inDailyRadar: feed === "daily_radar",
    inKsaTracker: belongsToKsaTracker(incoming, feed),
  };
}

/** Changes needed to fold an incoming record into a stored one. Empty when nothing is new. */
export function diffMerge(
  existing: StoredPaper,
  incoming: RawPaper,
  feed: PipelineRunType,
): PaperPatch {
  const patch: PaperPatch = {};
  if (!existing.doi && incoming.doi) {
    patch.doi = incoming.doi;
  }
  if (!existing.abstract && incoming.abstract) {
    patch.abstract = incoming.abstract;
  }
  if (
    !existing.publishedDoi &&
    incoming.publishedDoi &&
    incoming.publishedDoi !== (existing.doi ?? patch.doi)
  ) {
    patch.publishedDoi = incoming.publishedDoi;
  }
  if (
    existing.publicationStatus === "preprint" &&
    incoming.publicationStatus === "peer_reviewed" &&
    incoming.doi !== null &&
    (incoming.doi === existing.doi || incoming.doi === existing.publishedDoi)
  ) {
    patch.publicationStatus = "peer_reviewed";
  }
  const codeUrls = mergeCodeUrls(existing.codeUrls, incoming.codeUrls);
  if (codeUrls.length > existing.codeUrls.length) {
    patch.codeUrls = codeUrls;
  }
  if (!existing.inDailyRadar && feed === "daily_radar") {
    patch.inDailyRadar = true;
  }
  if (!existing.inKsaTracker && belongsToKsaTracker(incoming, feed)) {
    patch.inKsaTracker = true;
  }
  return patch;
}

/**
 * Decides what to insert, update and link. Pure, so the dedup rules are testable without a
 * database. Duplicates inside the batch merge into the row that is about to be inserted.
 */
export function planUpserts(
  incoming: readonly RawPaper[],
  stored: readonly StoredPaper[],
  feed: PipelineRunType,
): UpsertPlan {
  const index = new PaperIndex();
  for (const paper of stored) {
    index.add({ ...paper });
  }
  const inserts = new Map<string, StoredPaper>();
  const patches = new Map<string, PaperPatch>();
  const links = new Map<string, { paperId: string; slug: KsaInstitutionSlug }>();

  for (const paper of incoming) {
    let target = index.find(paper);
    if (target) {
      const patch = diffMerge(target, paper, feed);
      Object.assign(target, patch);
      if (!inserts.has(target.id) && Object.keys(patch).length > 0) {
        patches.set(target.id, { ...patches.get(target.id), ...patch });
      }
    } else {
      target = toStoredPaper(paper, feed);
      inserts.set(target.id, target);
    }
    index.add(target);

    for (const slug of paper.ksaInstitutionSlugs ?? []) {
      links.set(`${target.id}:${slug}`, { paperId: target.id, slug });
    }
  }

  return {
    inserts: [...inserts.values()],
    updates: [...patches].map(([id, patch]) => ({ id, patch })),
    links: [...links.values()],
    newCount: inserts.size,
    mergedCount: incoming.length - inserts.size,
  };
}
