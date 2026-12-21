import type { Pillar } from "../../src/lib/types";
import type { PaperTriageOutput } from "./schemas";

export const MAX_RADAR_TRIAGE_PER_RUN = 120;
export const MAX_RADAR_SELECTED_PER_DAY = 12;
export const MAX_PER_PILLAR_PER_EDITION = 4;
export const MIN_RADAR_KSA_SCORE = 3;
export const MAX_KSA_TRIAGE_PER_RUN = 60;
export const MAX_KSA_ANALYZED_PER_RUN = 30;

export type RankableCandidate = {
  paperId: string;
  /** YYYY-MM-DD. */
  publishedAt: string;
  isKsaAuthored: boolean;
  hasCodeUrls: boolean;
  triage: PaperTriageOutput;
};

export function isRadarEligible(
  triage: PaperTriageOutput,
  minKsaScore: number = MIN_RADAR_KSA_SCORE,
): boolean {
  return (
    triage.is_biotech_relevant &&
    triage.pillars.length > 0 &&
    triage.ksa_relevance_score >= minKsaScore
  );
}

/** The same bar as Daily Radar, without its competition for places. */
export function isKsaBiotechQualified(triage: PaperTriageOutput): boolean {
  return isRadarEligible(triage, MIN_RADAR_KSA_SCORE);
}

/**
 * 0.55 x KSA relevance + 0.45 x significance, +0.15 for a KSA author and +0.10 for code links.
 * Summed in whole hundredths, because floating-point error would break real ties arbitrarily.
 */
export function compositeScore(candidate: RankableCandidate): number {
  const { triage, isKsaAuthored, hasCodeUrls } = candidate;
  const hundredths =
    55 * triage.ksa_relevance_score +
    45 * triage.scientific_significance_score +
    (isKsaAuthored ? 15 : 0) +
    (hasCodeUrls ? 10 : 0);
  return hundredths / 100;
}

/** Sort order: best first. Ties go to higher KSA relevance, then newer, then paper ID. */
export function compareCandidates(a: RankableCandidate, b: RankableCandidate): number {
  return (
    compositeScore(b) - compositeScore(a) ||
    b.triage.ksa_relevance_score - a.triage.ksa_relevance_score ||
    b.publishedAt.localeCompare(a.publishedAt) ||
    a.paperId.localeCompare(b.paperId)
  );
}

export type SelectionOptions = {
  maxSelected?: number;
  maxPerPillar?: number;
  minKsaScore?: number;
  /** Primary pillars of papers already in the edition, so that a re-run cannot exceed the caps. */
  existingPrimaryPillars?: readonly Pillar[];
};

/** Picks the day's edition. Short on quiet days: ineligible papers never fill the gap. */
export function selectDailyEdition<Candidate extends RankableCandidate>(
  candidates: readonly Candidate[],
  options: SelectionOptions = {},
): { selected: Candidate[]; rejected: Candidate[] } {
  const {
    maxSelected = MAX_RADAR_SELECTED_PER_DAY,
    maxPerPillar = MAX_PER_PILLAR_PER_EDITION,
    minKsaScore = MIN_RADAR_KSA_SCORE,
    existingPrimaryPillars = [],
  } = options;
  const pillarCounts = new Map<Pillar, number>();
  const count = (pillar: Pillar) => pillarCounts.get(pillar) ?? 0;
  for (const pillar of existingPrimaryPillars) {
    pillarCounts.set(pillar, count(pillar) + 1);
  }

  const places = maxSelected - existingPrimaryPillars.length;
  const selected: Candidate[] = [];
  const rejected: Candidate[] = [];
  for (const candidate of [...candidates].sort(compareCandidates)) {
    const primaryPillar = candidate.triage.pillars[0];
    if (
      isRadarEligible(candidate.triage, minKsaScore) &&
      selected.length < places &&
      count(primaryPillar) < maxPerPillar
    ) {
      pillarCounts.set(primaryPillar, count(primaryPillar) + 1);
      selected.push(candidate);
    } else {
      rejected.push(candidate);
    }
  }
  return { selected, rejected };
}
