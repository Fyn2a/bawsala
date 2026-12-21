import type { PromptPaperInput } from "./prompts";
import type { PaperAnalysisOutput, PaperTriageOutput } from "./schemas";
import type { RankableCandidate } from "./selector";

export function makeTriage(overrides: Partial<PaperTriageOutput> = {}): PaperTriageOutput {
  return {
    is_biotech_relevant: true,
    pillars: ["genomics"],
    ksa_relevance_score: 4,
    scientific_significance_score: 3,
    one_line_reason: "Releases a variant-calling tool that clinical labs can run locally.",
    ...overrides,
  };
}

export function makeAnalysis(overrides: Partial<PaperAnalysisOutput> = {}): PaperAnalysisOutput {
  return {
    summary_what_found: "A new caller finds 12% more structural variants.",
    summary_why_matters: "The result suggests fewer missed diagnoses, if confirmed.",
    approach_type: "computational_ai",
    pillars: ["genomics"],
    methods_and_tools: {
      experimental_methods: ["scRNA-seq"],
      ai_models_tools: ["ESM-2"],
      stated_in_abstract: true,
    },
    ksa_relevance_score: 4,
    ksa_relevance_reason: "Runs on one GPU, so a hospital lab can screen recessive variants on site.",
    ...overrides,
  };
}

export function makePromptInput(overrides: Partial<PromptPaperInput> = {}): PromptPaperInput {
  return {
    title: "A variant caller for consanguineous cohorts",
    abstract: "We present a variant caller.",
    journalOrServer: "bioRxiv",
    publicationStatus: "preprint",
    isKsaAuthored: false,
    ...overrides,
  };
}

export function makeCandidate(
  paperId: string,
  triage: Partial<PaperTriageOutput> = {},
  overrides: Partial<RankableCandidate> = {},
): RankableCandidate {
  return {
    paperId,
    publishedAt: "2026-12-18",
    isKsaAuthored: false,
    hasCodeUrls: false,
    triage: makeTriage(triage),
    ...overrides,
  };
}
