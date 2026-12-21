import type { PrimarySource } from "../src/lib/types";
import { matchTopic, type TopicMatch } from "./keywords";
import type { RawPaper } from "./lib/types";

export const MIN_ABSTRACT_WORDS = 80;
/** A passing mention is one term in the abstract; a paper about the topic has more. */
const MIN_ABSTRACT_MATCHES = 2;

type RadarSource = Exclude<PrimarySource, "openalex">;

/** They add up to 100, the top of the 50-100 daily target in docs/ai-rubric-specs.md. */
export const MAX_PER_SOURCE: Readonly<Record<RadarSource, number>> = {
  biorxiv: 35,
  medrxiv: 15,
  pubmed: 30,
  arxiv: 20,
};

export type FilterOptions = {
  minAbstractWords?: number;
  maxPerSource?: Partial<Record<PrimarySource, number>>;
};

export type RejectionReason = "shortAbstract" | "noise" | "offTopic" | "overCap";

export type FilterResult = {
  kept: RawPaper[];
  rejected: Record<RejectionReason, number>;
};

const NOISE_PUBLICATION_TYPES: ReadonlySet<string> = new Set([
  "letter",
  "editorial",
  "comment",
  "case reports",
  "published erratum",
  "retraction of publication",
  "retracted publication",
  // How medRxiv marks withdrawn preprints.
  "withdrawn",
]);

// Kept narrow on purpose: "Correction of a CFTR mutation" and "Retraction of axons" are research.
const NOISE_TITLE_PATTERNS: readonly RegExp[] = [
  /^(?:guest )?editorial(?:\s*[:.\u2013\u2014-]|$)/i,
  /^letters? to the editor/i,
  /^letter\s*:/i,
  /^comments? on\b/i,
  /^commentary\s*[:.]/i,
  /^(?:author |publisher )?correction(?: to\b|\s*:)/i,
  /^(?:erratum|errata|corrigendum|corrigenda)\b/i,
  /^(?:retracted|retraction|withdrawn|withdrawal)\s*:/i,
  /^retraction (?:note|notice)\b/i,
  /^book review\b/i,
  /\bcase report\b/i,
  /\bcase of an?\b/i,
  /\bcase series\b/i,
  /^abstract supplement\b/i,
  /\b(?:conference|meeting|symposium|congress) abstracts?\b/i,
  /\b(?:study|trial) protocol\b/i,
  /^protocol for\b/i,
  /\b(?:systematic|scoping|umbrella|narrative) review\b/i,
  // Pooling genome-wide data is primary genomics research, unlike pooling published results.
  /^(?!.*(?:genom|gwas|exome|transcriptom|multi-?omic)).*\bmeta-analys[ei]s\b/i,
];

function hasEnoughAbstract(abstract: string | null, minWords: number): boolean {
  return abstract !== null && abstract.trim().split(/\s+/).length >= minWords;
}

function isNoiseTitle(title: string): boolean {
  return NOISE_TITLE_PATTERNS.some((pattern) => pattern.test(title.trim()));
}

/**
 * The abstract-length and noise-title rules on their own, for stored papers. KSA Tracker records
 * skip the Stage 1 filter, so the AI stage applies these before spending tokens.
 */
export function isWorthAnalyzing(paper: Pick<RawPaper, "title" | "abstract">): boolean {
  return hasEnoughAbstract(paper.abstract, MIN_ABSTRACT_WORDS) && !isNoiseTitle(paper.title);
}

function isNoise(paper: RawPaper): boolean {
  return (
    (paper.publicationTypes ?? []).some((type) => NOISE_PUBLICATION_TYPES.has(type.toLowerCase())) ||
    isNoiseTitle(paper.title)
  );
}

/** Subject categories are not used: "cell biology" says nothing about fit with the pillars. */
function isOnTopic(paper: RawPaper, match: TopicMatch): boolean {
  return matchTopic(paper.title).topic !== null || match.score >= MIN_ABSTRACT_MATCHES;
}

type Candidate = TopicMatch & { paper: RawPaper };

function byRelevance(a: Candidate, b: Candidate): number {
  return (
    b.score - a.score ||
    b.paper.publishedAt.localeCompare(a.paper.publishedAt) ||
    a.paper.sourceId.localeCompare(b.paper.sourceId)
  );
}

/**
 * Takes the best remaining paper of each topic in turn. A plain ranking would let genomics, which
 * has many more papers, crowd out desert agriculture.
 */
function selectBalanced(candidates: readonly Candidate[], limit: number): Candidate[] {
  const ranked = [...candidates].sort(byRelevance);
  const queues = new Map<string, Candidate[]>();
  for (const candidate of ranked) {
    const key = String(candidate.topic);
    queues.set(key, [...(queues.get(key) ?? []), candidate]);
  }
  const longestQueue = Math.max(0, ...[...queues.values()].map((queue) => queue.length));
  return Array.from({ length: longestQueue }, (_, round) =>
    [...queues.values()].flatMap((queue) => queue.slice(round, round + 1)),
  )
    .flat()
    .slice(0, limit);
}

/**
 * Stage 1 pre-filter for Daily Radar candidates. Pure and deterministic.
 * A source over its cap keeps a balanced mix of topics, most keyword matches first.
 * Not for OpenAlex KSA Tracker records, which are stored unfiltered.
 */
export function filterRadarCandidates(
  papers: readonly RawPaper[],
  options: FilterOptions = {},
): FilterResult {
  const { minAbstractWords = MIN_ABSTRACT_WORDS, maxPerSource = {} } = options;
  const limits: Partial<Record<PrimarySource, number>> = { ...MAX_PER_SOURCE, ...maxPerSource };
  const rejected = { shortAbstract: 0, noise: 0, offTopic: 0, overCap: 0 };
  const bySource = new Map<PrimarySource, Candidate[]>();

  for (const paper of papers) {
    if (!hasEnoughAbstract(paper.abstract, minAbstractWords)) {
      rejected.shortAbstract += 1;
      continue;
    }
    if (isNoise(paper)) {
      rejected.noise += 1;
      continue;
    }
    const match = matchTopic(`${paper.title}\n${paper.abstract}`);
    if (!isOnTopic(paper, match)) {
      rejected.offTopic += 1;
      continue;
    }
    const candidates = bySource.get(paper.primarySource) ?? [];
    candidates.push({ paper, ...match });
    bySource.set(paper.primarySource, candidates);
  }

  const kept: RawPaper[] = [];
  for (const [source, candidates] of bySource) {
    const limit = limits[source] ?? candidates.length;
    kept.push(...selectBalanced(candidates, limit).map(({ paper }) => paper));
    rejected.overCap += Math.max(0, candidates.length - limit);
  }
  return { kept, rejected };
}
