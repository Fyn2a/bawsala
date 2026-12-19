import { z } from "zod";

/**
 * Shared domain vocabulary. The value tuples are the single source of truth:
 * Postgres enums (src/db/schema.ts), Zod schemas and TypeScript types all derive from them.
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

export const primarySourceSchema = z.enum(PRIMARY_SOURCES);
export const publicationStatusSchema = z.enum(PUBLICATION_STATUSES);
export const triageStatusSchema = z.enum(TRIAGE_STATUSES);
export const approachTypeSchema = z.enum(APPROACH_TYPES);
export const pillarSchema = z.enum(PILLARS);
export const pipelineRunTypeSchema = z.enum(PIPELINE_RUN_TYPES);
export const pipelineRunStatusSchema = z.enum(PIPELINE_RUN_STATUSES);
export const ksaInstitutionSlugSchema = z.enum(KSA_INSTITUTION_SLUGS);

export const ksaRelevanceScoreSchema = z
  .number()
  .int()
  .min(MIN_KSA_RELEVANCE_SCORE)
  .max(MAX_KSA_RELEVANCE_SCORE);

export const paperAuthorSchema = z.object({
  name: z.string().trim().min(1),
  affiliation: z.string().optional(),
});

/** Keys stay snake_case because this object is stored verbatim as jsonb. */
export const methodsAndToolsSchema = z.object({
  experimental_methods: z.array(z.string()),
  ai_models_tools: z.array(z.string()),
  stated_in_abstract: z.boolean(),
});

export const institutionSeedSchema = z.object({
  slug: ksaInstitutionSlugSchema,
  shortName: z.string().min(1),
  fullName: z.string().min(1),
  rorId: z.string().regex(/^https:\/\/ror\.org\/0[a-z0-9]{6}[0-9]{2}$/, "Invalid ROR ID URL"),
  openalexId: z.string().min(1).nullable(),
});

export const institutionSeedListSchema = z.array(institutionSeedSchema).min(1);

export type PrimarySource = z.infer<typeof primarySourceSchema>;
export type PublicationStatus = z.infer<typeof publicationStatusSchema>;
export type TriageStatus = z.infer<typeof triageStatusSchema>;
export type ApproachType = z.infer<typeof approachTypeSchema>;
export type Pillar = z.infer<typeof pillarSchema>;
export type PipelineRunType = z.infer<typeof pipelineRunTypeSchema>;
export type PipelineRunStatus = z.infer<typeof pipelineRunStatusSchema>;
export type KsaInstitutionSlug = z.infer<typeof ksaInstitutionSlugSchema>;
export type PaperAuthor = z.infer<typeof paperAuthorSchema>;
export type MethodsAndTools = z.infer<typeof methodsAndToolsSchema>;
export type InstitutionSeed = z.infer<typeof institutionSeedSchema>;
