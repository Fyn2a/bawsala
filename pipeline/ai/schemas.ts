import { z } from "zod";

import {
  approachTypeSchema,
  ksaRelevanceScoreSchema,
  methodsAndToolsSchema,
  pillarSchema,
} from "../../src/lib/types";

/** Stage 2: a cheap verdict on every candidate. */
export const triageOutputSchema = z.object({
  is_biotech_relevant: z.boolean(),
  /** Most important first: the diversity cap counts the first one. */
  pillars: z.array(pillarSchema).max(2),
  ksa_relevance_score: ksaRelevanceScoreSchema,
  scientific_significance_score: z.number().int().min(1).max(5),
  one_line_reason: z.string().trim().min(1).max(240),
});

/**
 * Stage 3: the full brief. It has no field for code links on purpose: those come only from source
 * text (papers.code_urls), so the model cannot invent one.
 */
export const paperAnalysisOutputSchema = z.object({
  summary_what_found: z.string().trim().min(1),
  summary_why_matters: z.string().trim().min(1),
  approach_type: approachTypeSchema,
  pillars: z.array(pillarSchema).min(1).max(2),
  methods_and_tools: methodsAndToolsSchema,
  ksa_relevance_score: ksaRelevanceScoreSchema,
  ksa_relevance_reason: z.string().trim().min(1),
});

export type PaperTriageOutput = z.infer<typeof triageOutputSchema>;
export type PaperAnalysisOutput = z.infer<typeof paperAnalysisOutputSchema>;

function uniqueNonEmpty(items: readonly string[]): string[] {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

/** Removes duplicates and makes `stated_in_abstract` agree with the two method lists. */
export function normalizeAnalysisOutput(output: PaperAnalysisOutput): PaperAnalysisOutput {
  const experimental = uniqueNonEmpty(output.methods_and_tools.experimental_methods);
  const aiTools = uniqueNonEmpty(output.methods_and_tools.ai_models_tools);
  const isStated =
    output.methods_and_tools.stated_in_abstract && experimental.length + aiTools.length > 0;
  return {
    ...output,
    pillars: [...new Set(output.pillars)].slice(0, 2),
    methods_and_tools: {
      experimental_methods: isStated ? experimental : [],
      ai_models_tools: isStated ? aiTools : [],
      stated_in_abstract: isStated,
    },
  };
}

/** JSON Schema for Gemini's `responseJsonSchema`, without the `$schema` dialect marker. */
export function toResponseJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema, ...jsonSchema } = z.toJSONSchema(schema);
  void $schema;
  return jsonSchema;
}
