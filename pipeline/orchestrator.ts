import { parseArgs } from "node:util";

import {
  PRIMARY_SOURCES,
  type PipelineRunStatus,
  type PipelineRunType,
  type PrimarySource,
} from "../src/lib/types";
import { filterRadarCandidates } from "./filter";
import type { RawPaper, ReportIncomplete } from "./lib/types";

const SOURCES_BY_RUN: Record<PipelineRunType, readonly PrimarySource[]> = {
  daily_radar: ["biorxiv", "medrxiv", "pubmed", "arxiv"],
  ksa_tracker: ["openalex"],
};
const SOURCE_OPTIONS = ["all", "radar", "ksa", ...PRIMARY_SOURCES] as const;
type SourceOption = (typeof SOURCE_OPTIONS)[number];

const MAX_DAYS = 365;
const MAX_ERROR_LENGTH = 500;

export const USAGE = `Usage: npm run pipeline:fetch -- [options]

  --source=<name>  ${SOURCE_OPTIONS.join(" | ")} (default: all)
  --days=<number>  Days to look back (default: 2 for radar sources, 14 for openalex)
  --dry-run        Fetch and filter without writing to the database
  --help           Show this message`;

export type CliOptions = {
  source: SourceOption;
  days: number | undefined;
  isDryRun: boolean;
  isHelp: boolean;
};

/** Reads a numeric flag; an omitted flag stays undefined. */
export function parseWholeNumber(flag: string, raw: string | undefined, max: number): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!(Number.isInteger(value) && value >= 1 && value <= max)) {
    throw new Error(`--${flag} must be a whole number from 1 to ${max}, got "${raw}"`);
  }
  return value;
}

export function parseDays(raw: string | undefined): number | undefined {
  return parseWholeNumber("days", raw, MAX_DAYS);
}

export function parseCliOptions(args: string[]): CliOptions {
  const { values } = parseArgs({
    args,
    options: {
      source: { type: "string", default: "all" },
      days: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  const source = SOURCE_OPTIONS.find((option) => option === values.source);
  if (!source) {
    throw new Error(`Unknown --source "${values.source}". Use one of: ${SOURCE_OPTIONS.join(", ")}`);
  }
  return { source, days: parseDays(values.days), isDryRun: values["dry-run"], isHelp: values.help };
}

export type RunPlan = { runType: PipelineRunType; sources: readonly PrimarySource[] };

/** Groups the requested sources by run type. */
export function planRuns(source: SourceOption): RunPlan[] {
  const plans: RunPlan[] = [
    { runType: "daily_radar", sources: SOURCES_BY_RUN.daily_radar },
    { runType: "ksa_tracker", sources: SOURCES_BY_RUN.ksa_tracker },
  ];
  switch (source) {
    case "all":
      return plans;
    case "radar":
      return plans.filter(({ runType }) => runType === "daily_radar");
    case "ksa":
      return plans.filter(({ runType }) => runType === "ksa_tracker");
    default:
      return plans
        .filter(({ sources }) => sources.includes(source))
        .map(({ runType }) => ({ runType, sources: [source] }));
  }
}

/** Short message for logs and pipeline_runs. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error).slice(0, MAX_ERROR_LENGTH);
  }
  // Drizzle's own message is the full SQL with every parameter; the cause says what went wrong.
  const isQueryError = error.message.startsWith("Failed query") && error.cause instanceof Error;
  const message = isQueryError ? (error.cause as Error).message : error.message;
  return message.slice(0, MAX_ERROR_LENGTH);
}

export type AnalysisCounts = {
  analyzedCount: number;
  selectedCount: number;
  inputTokens: number;
  outputTokens: number;
};

export type RunOutcome = {
  status: Exclude<PipelineRunStatus, "running">;
  /** Records received from upstream, before the Stage 1 filter. */
  fetchedCount: number;
  newCount: number;
  errors: Record<string, string>;
  /** Absent when the run only fetched. */
  analysis?: AnalysisCounts;
};

/**
 * One outcome for a run that fetched and then analyzed. It is failed only if it achieved nothing:
 * analysis can still work through stored papers on a day when every source is down.
 */
export function combineOutcomes(fetched: RunOutcome, analyzed: RunOutcome): RunOutcome {
  const isSuccess = fetched.status === "success" && analyzed.status === "success";
  const isFailure = fetched.status === "failed" && !analyzed.analysis?.analyzedCount;
  return {
    status: isSuccess ? "success" : isFailure ? "failed" : "partial",
    fetchedCount: fetched.fetchedCount,
    newCount: fetched.newCount,
    errors: { ...fetched.errors, ...analyzed.errors },
    analysis: analyzed.analysis,
  };
}

export type RunSteps = {
  /** Calling `onIncomplete` keeps the papers but makes the run at best partial. */
  fetchSource: (source: PrimarySource, onIncomplete: ReportIncomplete) => Promise<RawPaper[]>;
  /** Omitted on a dry run. */
  load?: (
    papers: RawPaper[],
    feed: PipelineRunType,
  ) => Promise<{ newCount: number; mergedCount: number }>;
  log?: (message: string) => void;
};

/**
 * Runs every source of one run type. A failing source is recorded and the others still run.
 * `priorErrors` are non-fatal problems from earlier steps; they make the run at best partial.
 */
export async function executeRun(
  { runType, sources }: RunPlan,
  { fetchSource, load, log = console.log }: RunSteps,
  priorErrors: Record<string, string> = {},
): Promise<RunOutcome> {
  const errors = { ...priorErrors };
  let fetchedCount = 0;
  let newCount = 0;
  let failedSources = 0;

  for (const source of sources) {
    try {
      const fetched = await fetchSource(source, (message) => {
        errors[source] = message;
        log(`[${source}] ${message}`);
      });
      fetchedCount += fetched.length;
      let summary = `[${source}] fetched ${fetched.length}`;

      let papers = fetched;
      if (runType === "daily_radar") {
        const { kept, rejected } = filterRadarCandidates(fetched);
        papers = kept;
        summary += `, kept ${kept.length} (short abstract ${rejected.shortAbstract}, noise ${rejected.noise}, off topic ${rejected.offTopic}, over cap ${rejected.overCap})`;
      }
      if (load) {
        const result = await load(papers, runType);
        newCount += result.newCount;
        summary += `, new ${result.newCount}, merged ${result.mergedCount}`;
      }
      log(summary);
    } catch (error) {
      failedSources += 1;
      errors[source] = describeError(error);
      log(`[${source}] failed: ${errors[source]}`);
    }
  }

  const hasErrors = Object.keys(errors).length > 0;
  const status = failedSources === sources.length ? "failed" : hasErrors ? "partial" : "success";
  return { status, fetchedCount, newCount, errors };
}

async function orFailed(key: string, work: () => Promise<RunOutcome>): Promise<RunOutcome> {
  try {
    return await work();
  } catch (error) {
    const errors = { [key]: describeError(error) };
    console.error(`[${key}] failed: ${errors[key]}`);
    return { status: "failed", fetchedCount: 0, newCount: 0, errors };
  }
}

export type DailySteps = {
  fetch: (plan: RunPlan) => Promise<RunOutcome>;
  analyze: (runType: PipelineRunType) => Promise<RunOutcome>;
  /** Omitted on a dry run. */
  createLog?: (runType: PipelineRunType) => RunLog;
  report: (runType: PipelineRunType, outcome: RunOutcome) => void;
};

/**
 * Fetches every feed, then analyzes every feed, with one log row per feed. Fetching all first
 * matters because OpenAlex tells the radar which of its papers have a KSA author.
 */
export async function runDaily(plans: readonly RunPlan[], steps: DailySteps): Promise<void> {
  const open: Array<{ runLog: RunLog; id: string }> = [];
  try {
    const fetchedRuns = [];
    for (const plan of plans) {
      const runLog = steps.createLog?.(plan.runType);
      const entry = runLog && { runLog, id: await runLog.start() };
      if (entry) {
        open.push(entry);
      }
      fetchedRuns.push({ plan, entry, fetched: await orFailed("fetch", () => steps.fetch(plan)) });
    }
    for (const { plan, entry, fetched } of fetchedRuns) {
      const analyzed = await orFailed("analysis", () => steps.analyze(plan.runType));
      const outcome = combineOutcomes(fetched, analyzed);
      if (entry) {
        await entry.runLog.finish(entry.id, outcome);
        open.splice(open.indexOf(entry), 1);
      }
      steps.report(plan.runType, outcome);
    }
  } catch (error) {
    // Only logging can fail here. Close what is still open, so that no row stays running.
    const errors = { pipeline: describeError(error) };
    for (const { runLog, id } of open) {
      try {
        await runLog.finish(id, { status: "failed", fetchedCount: 0, newCount: 0, errors });
      } catch (logError) {
        console.error(`Could not log the failed run: ${describeError(logError)}`);
      }
    }
    throw error;
  }
}

export type RunLog = {
  /** Creates the `running` row and returns its ID. */
  start: () => Promise<string>;
  finish: (id: string, outcome: RunOutcome) => Promise<void>;
};

/** Runs `work` between the two log entries, so that a crash is logged instead of left running. */
export async function runLogged(
  { start, finish }: RunLog,
  work: () => Promise<RunOutcome>,
): Promise<RunOutcome> {
  const id = await start();
  try {
    const outcome = await work();
    await finish(id, outcome);
    return outcome;
  } catch (error) {
    const errors = { pipeline: describeError(error) };
    try {
      await finish(id, { status: "failed", fetchedCount: 0, newCount: 0, errors });
    } catch (logError) {
      console.error(`Could not log the failed run: ${describeError(logError)}`);
    }
    throw error;
  }
}
