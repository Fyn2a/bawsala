import { z } from "zod";

import {
  PRIMARY_SOURCES,
  PUBLICATION_STATUSES,
  TRIAGE_STATUSES,
  APPROACH_TYPES,
  PILLARS,
  PIPELINE_RUN_TYPES,
  PIPELINE_RUN_STATUSES,
  KSA_INSTITUTION_SLUGS,
  MIN_KSA_RELEVANCE_SCORE,
  MAX_KSA_RELEVANCE_SCORE,
} from "./vocabulary";

/** Zod schemas and TypeScript types for the shared vocabulary, which is re-exported from here. */
export * from "./vocabulary";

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
