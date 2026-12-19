import { z } from "zod";

import {
  ksaInstitutionSlugSchema,
  paperAuthorSchema,
  primarySourceSchema,
  publicationStatusSchema,
} from "../../src/lib/types";

export const MAX_AUTHORS = 10;

/** A record from any upstream source, normalized and ready for filtering and loading. */
export const rawPaperSchema = z.object({
  primarySource: primarySourceSchema,
  sourceId: z.string().trim().min(1),
  /** Already passed through normalizeDoi. */
  doi: z.string().min(1).nullable(),
  title: z.string().trim().min(1),
  abstract: z.string().trim().min(1).nullable(),
  authors: z.array(paperAuthorSchema).transform((authors) => authors.slice(0, MAX_AUTHORS)),
  journalOrServer: z.string().trim().min(1),
  publishedAt: z.iso.date(),
  publicationStatus: publicationStatusSchema,
  publishedDoi: z.string().min(1).nullable(),
  sourceUrl: z.url(),
  codeUrls: z.array(z.url()),
  sourceCategory: z.string().nullable().optional(),
  publicationTypes: z.array(z.string()).optional(),
  ksaInstitutionSlugs: z.array(ksaInstitutionSlugSchema).optional(),
});

export type RawPaper = z.infer<typeof rawPaperSchema>;

/** Injection points that let tests run offline, without real delays or a moving clock. */
export type FetcherDeps = {
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  now?: Date;
};

/** Called when a fetch succeeds but leaves out part of the window. */
export type ReportIncomplete = (message: string) => void;

/** Keeps the valid items and warns about the rest, so one malformed record cannot fail a batch. */
export function parseValid<Schema extends z.ZodType>(
  schema: Schema,
  items: readonly unknown[],
  label: string,
): z.output<Schema>[] {
  const valid: z.output<Schema>[] = [];
  let firstIssue: string | undefined;
  for (const item of items) {
    const result = schema.safeParse(item);
    if (result.success) {
      valid.push(result.data);
    } else {
      const issue = result.error.issues[0];
      firstIssue ??= `${issue?.path.join(".")}: ${issue?.message}`;
    }
  }
  // Every record failing means the upstream format changed, which must not look like a quiet day.
  if (items.length > 0 && valid.length === 0) {
    throw new Error(`${label}: all ${items.length} records failed validation (${firstIssue})`);
  }
  if (valid.length < items.length) {
    console.warn(
      `[${label}] Skipped ${items.length - valid.length} of ${items.length} invalid records (first issue: ${firstIssue})`,
    );
  }
  return valid;
}
