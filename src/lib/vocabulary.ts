/**
 * Shared domain vocabulary. The value tuples are the single source of truth:
 * Postgres enums (src/db/schema.ts), Zod schemas and TypeScript types all derive from them.
 * Browser code imports this file rather than ./types, which would ship Zod to every visitor.
 */

export const PRIMARY_SOURCES = ["biorxiv", "medrxiv", "pubmed", "arxiv", "openalex"] as const;
export const PUBLICATION_STATUSES = ["preprint", "peer_reviewed"] as const;
export const TRIAGE_STATUSES = ["selected", "rejected", "ksa_only"] as const;
export const APPROACH_TYPES = ["wet_lab", "computational_ai", "hybrid"] as const;
export const PILLARS = ["genomics", "biomanufacturing", "vaccines", "desert_agbio"] as const;
export const PIPELINE_RUN_TYPES = ["daily_radar", "ksa_tracker"] as const;
export const PIPELINE_RUN_STATUSES = ["running", "success", "partial", "failed"] as const;
export const KSA_INSTITUTION_SLUGS = ["kaust", "kfshrc", "ksu", "kaimrc"] as const;

export const MIN_KSA_RELEVANCE_SCORE = 1;
export const MAX_KSA_RELEVANCE_SCORE = 5;
