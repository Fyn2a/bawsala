// Pure formatting for the daily run's console output, GitHub step summary and annotations.
import type { PipelineRunType } from "../src/lib/types";
import type { AnalysisCounts, RunOutcome } from "./orchestrator";

const MAX_ERRORS_PER_FEED = 20;
const MAX_ERRORS_IN_WARNING = 3;
const MAX_ERROR_LENGTH = 300;
/** Shorter values would match unrelated text. */
const MIN_SECRET_LENGTH = 4;

const SECRET_NAMES = ["DATABASE_URL", "GEMINI_API_KEY", "OPENALEX_API_KEY", "NCBI_API_KEY", "NCBI_EMAIL"];

const NO_ANALYSIS: AnalysisCounts = { analyzedCount: 0, selectedCount: 0, inputTokens: 0, outputTokens: 0 };

export type FeedResult = { runType: PipelineRunType; outcome: RunOutcome };

export type DailySummary = {
  editionDate: string;
  isDryRun: boolean;
  /** Absent when the AI stage did not run. */
  model?: string;
  feeds: FeedResult[];
  /** What stopped the whole run, if anything did. */
  fatalError?: string;
};

/**
 * Values that must not appear in a summary. GitHub masks a secret only where it appears whole, but
 * database errors quote parts of the connection string, such as the host or the user.
 */
export function collectSecrets(env: Readonly<Record<string, string | undefined>>): string[] {
  const values = SECRET_NAMES.map((name) => env[name] ?? "");
  const databaseUrl = env.DATABASE_URL ?? "";
  if (URL.canParse(databaseUrl)) {
    const { hostname, username, password } = new URL(databaseUrl);
    values.push(hostname, username, password);
    try {
      values.push(decodeURIComponent(username), decodeURIComponent(password));
    } catch {
      // Not valid percent-encoding, so there is no decoded form to hide.
    }
  }
  // Longest first, so that a value is not left half hidden by one that it contains.
  return [...new Set(values)]
    .filter((value) => value.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
}

/** Workflow commands are line-based, and GitHub decodes these three sequences. */
function escapeCommand(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

/** Tells GitHub Actions to hide a value in the rest of the job's log. */
export const formatMask = (secret: string): string => `::add-mask::${escapeCommand(secret)}`;

/** One line of bounded length without secrets. Redacts first, so that no secret is cut in half. */
function cleanError(message: string, secrets: readonly string[]): string {
  const redacted = secrets.reduce((text, secret) => text.replaceAll(secret, "***"), message);
  const line = redacted.replace(/\s+/g, " ").trim();
  return line.length > MAX_ERROR_LENGTH ? `${line.slice(0, MAX_ERROR_LENGTH)}…` : line;
}

/** Error text comes from upstream services; in a code span it cannot add links, HTML or mentions. */
const codeSpan = (text: string): string => `\`${text.replaceAll("`", "'") || "(empty)"}\``;

export function formatConsoleOutcome({ runType, outcome }: FeedResult, isDryRun: boolean): string {
  const stored = isDryRun ? "dry run, nothing written" : `new ${outcome.newCount}`;
  const { analyzedCount, selectedCount, inputTokens, outputTokens } = outcome.analysis ?? NO_ANALYSIS;
  return `${runType}: ${outcome.status} (fetched ${outcome.fetchedCount}, ${stored}, analyzed ${analyzedCount}, briefs ${selectedCount}, input tokens ${inputTokens}, output tokens ${outputTokens})`;
}

/** A GitHub Actions annotation for a partial run; undefined for any other status. */
export function formatPartialWarning(
  { runType, outcome }: FeedResult,
  secrets: readonly string[] = [],
): string | undefined {
  if (outcome.status !== "partial") {
    return undefined;
  }
  const errors = Object.entries(outcome.errors);
  const shown = errors
    .slice(0, MAX_ERRORS_IN_WARNING)
    .map(([key, message]) => `${key}: ${cleanError(message, secrets)}`);
  const hiddenCount = errors.length - shown.length;
  const details = [...shown, ...(hiddenCount > 0 ? [`and ${hiddenCount} more`] : [])].join("; ");
  const message = `${runType} finished partial. ${details || "See the log."}`;
  return `::warning title=Partial pipeline run::${escapeCommand(message)}`;
}

function formatFeedRow({ runType, outcome }: FeedResult): string {
  const { analyzedCount, selectedCount, inputTokens, outputTokens } = outcome.analysis ?? NO_ANALYSIS;
  const cells = [
    `\`${runType}\``,
    outcome.status,
    outcome.fetchedCount,
    outcome.newCount,
    analyzedCount,
    selectedCount,
    inputTokens,
    outputTokens,
  ];
  return `| ${cells.join(" | ")} |`;
}

function formatFeedErrors({ runType, outcome }: FeedResult, secrets: readonly string[]): string[] {
  const errors = Object.entries(outcome.errors);
  if (errors.length === 0) {
    return [];
  }
  const items = errors
    .slice(0, MAX_ERRORS_PER_FEED)
    .map(([key, message]) => `- ${codeSpan(key)}: ${codeSpan(cleanError(message, secrets))}`);
  const hiddenCount = errors.length - items.length;
  return [
    "",
    `**\`${runType}\`** (${errors.length})`,
    "",
    ...items,
    ...(hiddenCount > 0 ? [`- …and ${hiddenCount} more, see the log`] : []),
  ];
}

/** The Markdown appended to $GITHUB_STEP_SUMMARY. */
export function formatStepSummary(summary: DailySummary, secrets: readonly string[] = []): string {
  const { editionDate, isDryRun, model, feeds, fatalError } = summary;
  const feedErrors = feeds.flatMap((feed) => formatFeedErrors(feed, secrets));
  const fatalLines = fatalError === undefined ? [] : ["", `- ${codeSpan(cleanError(fatalError, secrets))}`];
  return [
    "## Bawsala SA daily pipeline",
    "",
    `- **Edition:** ${editionDate}`,
    `- **Mode:** ${isDryRun ? "dry-run (nothing written)" : "live"}`,
    `- **Gemini model:** ${model ? codeSpan(model) : "not used"}`,
    "",
    ...(feeds.length > 0
      ? [
          "| Feed | Status | Fetched | New | Analyzed | Briefs | Input Tokens | Output Tokens |",
          "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
          ...feeds.map(formatFeedRow),
        ]
      : ["No feed finished."]),
    ...(fatalLines.length + feedErrors.length > 0 ? ["", "### Errors", ...fatalLines, ...feedErrors] : []),
    "",
  ].join("\n");
}
