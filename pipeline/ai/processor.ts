import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";

import { paperAnalyses, papers } from "../../src/db/schema";
import type { Pillar, PipelineRunType, TriageStatus } from "../../src/lib/types";
import { findCodeUrlsViaEuropePmc } from "../enrich/europepmc";
import { isWorthAnalyzing } from "../filter";
import { mapWithConcurrency } from "../lib/concurrency";
import { shiftIsoDate, toIsoDate } from "../lib/dates";
import { mergeCodeUrls } from "../lib/normalize";
import type { Database } from "../loader";
import { describeError, type RunOutcome } from "../orchestrator";
import { AiRequestError, type AiClient, type TokenUsage } from "./client";
import { dropUngroundedMethods } from "./grounding";
import { detectBannedFluff, PROMPT_VERSION, type PromptPaperInput } from "./prompts";
import { normalizeAnalysisOutput, type PaperAnalysisOutput, type PaperTriageOutput } from "./schemas";
import {
  compareCandidates,
  isKsaBiotechQualified,
  isRadarEligible,
  MAX_KSA_ANALYZED_PER_RUN,
  MAX_KSA_TRIAGE_PER_RUN,
  MAX_RADAR_SELECTED_PER_DAY,
  MAX_RADAR_TRIAGE_PER_RUN,
  MIN_RADAR_KSA_SCORE,
  selectDailyEdition,
  type RankableCandidate,
} from "./selector";

/** Wide enough to pick up papers left over from a few failed or skipped days. */
export const RADAR_WINDOW_DAYS = 7;
const CONCURRENCY = 3;

export type AnalysisOptions = {
  db: Database;
  aiClient: AiClient;
  /** Lowers the triage cap for a smoke test. It cannot raise it. */
  limit?: number;
  /** Calls the model and Europe PMC, but writes nothing. */
  isDryRun?: boolean;
  findCodeUrls?: (doi: string) => Promise<string[]>;
  log?: (message: string) => void;
};

export type RadarAnalysisOptions = AnalysisOptions & {
  /** YYYY-MM-DD; today in UTC by default. */
  editionDate?: string;
  windowDays?: number;
  now?: Date;
};

type BriefStatus = Exclude<TriageStatus, "rejected">;

export type CuratedBrief = {
  status: BriefStatus;
  paperId: string;
  title: string;
  journalOrServer: string;
  sourceUrl: string;
  isKsaAuthored: boolean;
  codeUrls: string[];
  /** The code links that Europe PMC added. */
  recoveredCodeUrls: string[];
  significanceScore: number;
  analysis: PaperAnalysisOutput;
  fluffWarnings: string[];
};

export type AnalysisResult = {
  /** Papers that got a verdict: briefs plus rejections. Failed papers are only in `errors`. */
  analyzedCount: number;
  /** Papers that got a full brief. */
  selectedCount: number;
  rejectedCount: number;
  usage: TokenUsage;
  /** Keyed by paper ID, or `gemini_quota` when the daily quota ran out. */
  errors: Record<string, string>;
  briefs: CuratedBrief[];
};

const candidateColumns = {
  id: papers.id,
  doi: papers.doi,
  title: papers.title,
  abstract: papers.abstract,
  journalOrServer: papers.journalOrServer,
  publishedAt: papers.publishedAt,
  publicationStatus: papers.publicationStatus,
  sourceUrl: papers.sourceUrl,
  codeUrls: papers.codeUrls,
  inKsaTracker: papers.inKsaTracker,
};

type CandidatePaper = Pick<typeof papers.$inferSelect, keyof typeof candidateColumns> & {
  abstract: string;
};
type TriagedPaper = RankableCandidate & { paper: CandidatePaper };
type AnalysisRow = Omit<typeof paperAnalyses.$inferInsert, "paperId" | "modelUsed" | "promptVersion">;

/** Papers matching `conditions`, newest first, joined to their analysis under this prompt version. */
async function findCandidates(
  db: Database,
  conditions: SQL | undefined,
  limit?: number,
): Promise<CandidatePaper[]> {
  const query = db
    .select(candidateColumns)
    .from(papers)
    .leftJoin(
      paperAnalyses,
      and(eq(paperAnalyses.paperId, papers.id), eq(paperAnalyses.promptVersion, PROMPT_VERSION)),
    )
    .where(and(isNotNull(papers.abstract), conditions))
    .orderBy(desc(papers.publishedAt), papers.id);
  const rows = await (limit === undefined ? query : query.limit(limit));
  return rows.flatMap((row) => (row.abstract === null ? [] : [{ ...row, abstract: row.abstract }]));
}

/** Primary pillars of the papers already published in an edition. */
async function loadEditionPillars(db: Database, editionDate: string): Promise<Pillar[]> {
  const rows = await db
    .select({ pillars: paperAnalyses.pillars })
    .from(paperAnalyses)
    .where(
      and(
        eq(paperAnalyses.editionDate, editionDate),
        eq(paperAnalyses.triageStatus, "selected"),
        eq(paperAnalyses.promptVersion, PROMPT_VERSION),
      ),
    );
  return rows.map(({ pillars }) => pillars[0]);
}

/** Statuses that each verdict may replace. A published brief is never replaced within a version. */
const REPLACEABLE: Record<TriageStatus, TriageStatus[]> = {
  selected: ["rejected", "ksa_only"],
  ksa_only: ["rejected", "ksa_only"],
  rejected: ["rejected"],
};

function toPromptInput(paper: CandidatePaper): PromptPaperInput {
  return {
    title: paper.title,
    abstract: paper.abstract,
    journalOrServer: paper.journalOrServer,
    publicationStatus: paper.publicationStatus,
    isKsaAuthored: paper.inKsaTracker,
  };
}

/** The steps both feeds share, and the totals of one run. */
class CurationRun {
  readonly result: AnalysisResult = {
    analyzedCount: 0,
    selectedCount: 0,
    rejectedCount: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
    errors: {},
    briefs: [],
  };
  readonly log: (message: string) => void;
  private readonly db: Database;
  private readonly aiClient: AiClient;
  private readonly isDryRun: boolean;
  private readonly findCodeUrls: (doi: string) => Promise<string[]>;
  /** Set when the daily quota runs out. The model is not called again in this run. */
  isQuotaSpent = false;

  constructor(
    private readonly feed: PipelineRunType,
    options: AnalysisOptions,
  ) {
    this.db = options.db;
    this.aiClient = options.aiClient;
    this.isDryRun = options.isDryRun ?? false;
    this.findCodeUrls = options.findCodeUrls ?? ((doi) => findCodeUrlsViaEuropePmc(doi));
    this.log = options.log ?? console.log;
  }

  /** Stage 2. Papers whose triage failed are left out, so the next run tries them again. */
  async triage(candidates: readonly CandidatePaper[]): Promise<TriagedPaper[]> {
    const triaged = await mapWithConcurrency(candidates, CONCURRENCY, (paper) =>
      this.attemptAi(paper, "triage", async () => {
        const { data, usage } = await this.aiClient.triagePaper(toPromptInput(paper));
        this.addUsage(usage);
        return {
          paper,
          paperId: paper.id,
          publishedAt: paper.publishedAt,
          isKsaAuthored: paper.inKsaTracker,
          hasCodeUrls: paper.codeUrls.length > 0,
          triage: data,
        };
      }),
    );
    return triaged.filter((item) => item !== undefined);
  }

  async reject(rejected: readonly TriagedPaper[]): Promise<void> {
    await mapWithConcurrency(rejected, CONCURRENCY, ({ paper, triage }) =>
      this.attempt(paper, "save rejection", async () => {
        await this.save(paper, {
          triageStatus: "rejected",
          editionDate: null,
          pillars: this.rejectedPillars(triage.is_biotech_relevant ? triage.pillars : []),
          ksaRelevanceScore: triage.ksa_relevance_score,
          ksaRelevanceReason: triage.one_line_reason,
        });
        this.countRejection();
      }),
    );
  }

  /** Stage 3 for each paper: code links, then the brief. */
  async brief(
    chosen: readonly TriagedPaper[],
    status: BriefStatus,
    editionDate: string | null,
  ): Promise<void> {
    const briefs = await mapWithConcurrency(chosen, CONCURRENCY, ({ paper, triage }) =>
      this.attemptAi(paper, "brief", () => this.briefPaper(paper, triage, status, editionDate)),
    );
    this.result.briefs.push(...briefs.filter((brief) => brief !== undefined));
  }

  private async briefPaper(
    paper: CandidatePaper,
    triage: PaperTriageOutput,
    status: BriefStatus,
    editionDate: string | null,
  ): Promise<CuratedBrief | undefined> {
    const recoveredCodeUrls = await this.enrichCodeUrls(paper);
    const { data, usage } = await this.aiClient.analyzePaper(toPromptInput(paper));
    this.addUsage(usage);
    const { output, dropped } = dropUngroundedMethods(data, `${paper.title}\n${paper.abstract}`);
    if (dropped.length > 0) {
      this.log(`[grounding] ${paper.id} removed methods not named in the abstract: ${dropped.join("; ")}`);
    }
    const analysis = normalizeAnalysisOutput(output);

    // The closer read can overturn triage. Publishing the paper anyway would show a score below
    // the cutoff that the edition promises.
    const isBelowCutoff = analysis.ksa_relevance_score < MIN_RADAR_KSA_SCORE;
    await this.save(paper, {
      triageStatus: isBelowCutoff ? "rejected" : status,
      editionDate: isBelowCutoff ? null : editionDate,
      summaryWhatFound: isBelowCutoff ? null : analysis.summary_what_found,
      summaryWhyMatters: isBelowCutoff ? null : analysis.summary_why_matters,
      methodsAndTools: isBelowCutoff ? null : analysis.methods_and_tools,
      approachType: isBelowCutoff ? null : analysis.approach_type,
      pillars: isBelowCutoff ? this.rejectedPillars(analysis.pillars) : analysis.pillars,
      ksaRelevanceScore: analysis.ksa_relevance_score,
      ksaRelevanceReason: analysis.ksa_relevance_reason,
    });
    if (isBelowCutoff) {
      this.log(`[brief] ${paper.id} rejected: full brief scored it ${analysis.ksa_relevance_score}`);
      this.countRejection();
      return undefined;
    }

    const fluffWarnings = detectBannedFluff(
      `${analysis.summary_why_matters}\n${analysis.ksa_relevance_reason}`,
    );
    if (fluffWarnings.length > 0) {
      this.log(`[fluff] ${paper.id} uses banned boilerplate: ${fluffWarnings.join(", ")}`);
    }
    this.result.analyzedCount += 1;
    this.result.selectedCount += 1;
    return {
      status,
      paperId: paper.id,
      title: paper.title,
      journalOrServer: paper.journalOrServer,
      sourceUrl: paper.sourceUrl,
      isKsaAuthored: paper.inKsaTracker,
      codeUrls: mergeCodeUrls(paper.codeUrls, recoveredCodeUrls),
      recoveredCodeUrls,
      significanceScore: triage.scientific_significance_score,
      analysis,
      fluffWarnings,
    };
  }

  /** Stage 3a. Returns the links that were added. */
  private async enrichCodeUrls(paper: CandidatePaper): Promise<string[]> {
    if (paper.codeUrls.length > 0 || !paper.doi) {
      return [];
    }
    const found = await this.findCodeUrls(paper.doi);
    if (found.length > 0 && !this.isDryRun) {
      await this.db
        .update(papers)
        .set({ codeUrls: mergeCodeUrls(paper.codeUrls, found) })
        .where(eq(papers.id, paper.id));
    }
    return found;
  }

  private async save(paper: CandidatePaper, row: AnalysisRow): Promise<void> {
    if (this.isDryRun) {
      return;
    }
    const values = { ...row, modelUsed: this.aiClient.model, analyzedAt: new Date() };
    await this.db
      .insert(paperAnalyses)
      .values({ ...values, paperId: paper.id, promptVersion: PROMPT_VERSION })
      .onConflictDoUpdate({
        target: [paperAnalyses.paperId, paperAnalyses.promptVersion],
        set: values,
        setWhere: inArray(paperAnalyses.triageStatus, REPLACEABLE[row.triageStatus]),
      });
  }

  /**
   * runKsaAnalysis gives a rejected paper that has pillars a second look. Its own rejections are
   * final, so they store none.
   */
  private rejectedPillars(pillars: readonly Pillar[]): Pillar[] {
    return this.feed === "ksa_tracker" ? [] : [...new Set(pillars)];
  }

  private countRejection(): void {
    this.result.analyzedCount += 1;
    this.result.rejectedCount += 1;
  }

  private addUsage({ inputTokens, outputTokens }: TokenUsage): void {
    this.result.usage.inputTokens += inputTokens;
    this.result.usage.outputTokens += outputTokens;
  }

  private stopForQuota(message: string): void {
    if (!this.isQuotaSpent) {
      this.isQuotaSpent = true;
      this.result.errors.gemini_quota = message;
      this.log(`[quota] Stopping, the next run continues: ${message}`);
    }
  }

  /** Runs an AI step for one paper, unless the daily quota has run out. */
  private async attemptAi<Value>(
    paper: CandidatePaper,
    step: string,
    work: () => Promise<Value>,
  ): Promise<Value | undefined> {
    return this.isQuotaSpent ? undefined : this.attempt(paper, step, work);
  }

  /** Records a failure against its paper, so that the rest of the batch continues. */
  private async attempt<Value>(
    paper: CandidatePaper,
    step: string,
    work: () => Promise<Value>,
  ): Promise<Value | undefined> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AiRequestError) {
        this.addUsage(error.usage);
        if (error.isDailyQuotaSpent) {
          this.stopForQuota(error.message);
          return undefined;
        }
      }
      this.result.errors[paper.id] = `${step}: ${describeError(error)}`;
      this.log(`[${step}] ${paper.id} failed: ${describeError(error)}`);
      return undefined;
    }
  }
}

/**
 * Builds a Daily Radar edition from stored papers that this prompt version has not judged yet.
 *
 * `ksa_only` papers also qualify, since they may have reached the radar after getting their KSA
 * brief. One that is not picked keeps that brief, so it competes again until it leaves the window.
 *
 * If the daily quota runs out, papers that only lost to the caps are not stored as rejected: they
 * lost to papers that got no brief, or to an incomplete field, so the next run ranks them again.
 */
export async function runRadarAnalysis(options: RadarAnalysisOptions): Promise<AnalysisResult> {
  const { db, now = new Date(), windowDays = RADAR_WINDOW_DAYS, limit = Infinity } = options;
  const today = toIsoDate(now);
  const editionDate = options.editionDate ?? today;
  const run = new CurationRun("daily_radar", options);

  const existingPrimaryPillars = await loadEditionPillars(db, editionDate);
  if (existingPrimaryPillars.length >= MAX_RADAR_SELECTED_PER_DAY) {
    // Triage now would reject every paper for lack of room. Tomorrow's edition can still use them.
    run.log(`[radar] The ${editionDate} edition is full; new papers wait for the next one`);
    return run.result;
  }

  const candidates = await findCandidates(
    db,
    and(
      eq(papers.inDailyRadar, true),
      gte(papers.publishedAt, shiftIsoDate(editionDate, -windowDays)),
      // A past edition cannot contain later papers. Otherwise there is no upper bound, because
      // journals often date an article to an issue that is still to come.
      editionDate < today ? lte(papers.publishedAt, editionDate) : undefined,
      or(isNull(paperAnalyses.id), eq(paperAnalyses.triageStatus, "ksa_only")),
    ),
    Math.min(limit, MAX_RADAR_TRIAGE_PER_RUN),
  );
  run.log(`[radar] Triaging ${candidates.length} papers for the ${editionDate} edition`);

  const triaged = await run.triage(candidates);
  const { selected, rejected } = selectDailyEdition(triaged, { existingPrimaryPillars });
  const ineligible = rejected.filter(({ triage }) => !isRadarEligible(triage));
  const overCap = rejected.filter(({ triage }) => isRadarEligible(triage));
  run.log(
    `[radar] Selected ${selected.length}, ineligible ${ineligible.length}, over the caps ${overCap.length}`,
  );
  await run.reject(ineligible);
  await run.brief(selected, "selected", editionDate);
  if (!run.isQuotaSpent) {
    await run.reject(overCap);
  }
  return run.result;
}

/**
 * Writes briefs for KSA Tracker papers that fit a pillar, and records the others as rejected.
 *
 * Papers that the radar rejected although they fit a pillar are judged again here, once. They lost
 * to the edition caps, which do not apply to this feed, or scored low before OpenAlex, which lags
 * by days, showed that they have a KSA author.
 */
export async function runKsaAnalysis(options: AnalysisOptions): Promise<AnalysisResult> {
  const { db, limit = Infinity } = options;
  const run = new CurationRun("ksa_tracker", options);

  const unanalyzed = await findCandidates(
    db,
    and(
      eq(papers.inKsaTracker, true),
      or(
        isNull(paperAnalyses.id),
        and(
          eq(paperAnalyses.triageStatus, "rejected"),
          sql`cardinality(${paperAnalyses.pillars}) > 0`,
        ),
      ),
    ),
  );
  // The cap comes after this check. In SQL, the skipped papers would use up the cap every day.
  const worthAnalyzing = unanalyzed.filter(isWorthAnalyzing);
  const candidates = worthAnalyzing.slice(0, Math.min(limit, MAX_KSA_TRIAGE_PER_RUN));
  run.log(
    `[ksa] Triaging ${candidates.length} of ${worthAnalyzing.length} papers (skipped ${unanalyzed.length - worthAnalyzing.length} with a short abstract or noise title)`,
  );

  const triaged = await run.triage(candidates);
  const qualified = triaged.filter(({ triage }) => isKsaBiotechQualified(triage)).sort(compareCandidates);
  const unqualified = triaged.filter(({ triage }) => !isKsaBiotechQualified(triage));
  const chosen = qualified.slice(0, MAX_KSA_ANALYZED_PER_RUN);
  // Papers over the cap get no row, so the next run picks them up.
  run.log(
    `[ksa] Qualified ${qualified.length}, rejected ${unqualified.length}, left for the next run ${qualified.length - chosen.length}`,
  );
  await run.reject(unqualified);
  await run.brief(chosen, "ksa_only", null);
  return run.result;
}

/** The analysis as a pipeline run that fetched nothing. */
export function toRunOutcome({ errors, usage, ...counts }: AnalysisResult): RunOutcome {
  const hasErrors = Object.keys(errors).length > 0;
  return {
    status: !hasErrors ? "success" : counts.analyzedCount > 0 ? "partial" : "failed",
    fetchedCount: 0,
    newCount: 0,
    errors,
    analysis: {
      analyzedCount: counts.analyzedCount,
      selectedCount: counts.selectedCount,
      ...usage,
    },
  };
}
