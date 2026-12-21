import { parseArgs } from "node:util";

import { z } from "zod";

import { toIsoDate } from "../lib/dates";
import { parseDays, parseWholeNumber } from "../orchestrator";
import { MAX_RADAR_TRIAGE_PER_RUN } from "./selector";

const FEEDS = ["all", "radar", "ksa"] as const;
export type Feed = (typeof FEEDS)[number];

export const ANALYZE_USAGE = `Usage: npm run pipeline:analyze -- [options]

Curates papers that are already in the database. Needs DATABASE_URL and GEMINI_API_KEY.

  --feed=<name>           ${FEEDS.join(" | ")} (default: all)
  --edition=<YYYY-MM-DD>  Daily Radar edition to fill (default: today, UTC)
  --limit=<number>        Papers to triage per feed, for a quick test. It cannot raise the built-in cap
  --dry-run               Call the model without writing to the database. Tokens are still billed
  --inspect               Print every brief, to check quality by hand
  --help                  Show this message`;

export const DAILY_USAGE = `Usage: npm run pipeline:daily -- [options]

Fetches new papers and curates them. Needs DATABASE_URL and GEMINI_API_KEY.

  --source=<name>         ${FEEDS.join(" | ")} (default: all)
  --days=<number>         Days to fetch (default: 2 for radar sources, 14 for openalex)
  --edition=<YYYY-MM-DD>  Daily Radar edition to fill (default: today, UTC)
  --dry-run               Write nothing. Newly fetched papers are not stored, so the AI stage reads
                          the papers already in the database. It is skipped if a variable is missing
  --help                  Show this message`;

export type AnalyzeOptions = {
  feed: Feed;
  editionDate: string;
  limit: number | undefined;
  isDryRun: boolean;
  isInspect: boolean;
  isHelp: boolean;
};

export type DailyOptions = {
  source: Feed;
  days: number | undefined;
  editionDate: string;
  isDryRun: boolean;
  isHelp: boolean;
};

function parseFeed(flag: string, raw: string): Feed {
  const feed = FEEDS.find((option) => option === raw);
  if (!feed) {
    throw new Error(`Unknown --${flag} "${raw}". Use one of: ${FEEDS.join(", ")}`);
  }
  return feed;
}

function parseEdition(raw: string | undefined, now: Date): string {
  if (raw === undefined) {
    return toIsoDate(now);
  }
  if (!z.iso.date().safeParse(raw).success) {
    throw new Error(`--edition must be a real date as YYYY-MM-DD, got "${raw}"`);
  }
  return raw;
}

export function parseAnalyzeOptions(args: string[], now: Date = new Date()): AnalyzeOptions {
  const { values } = parseArgs({
    args,
    options: {
      feed: { type: "string", default: "all" },
      edition: { type: "string" },
      limit: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      inspect: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  return {
    feed: parseFeed("feed", values.feed),
    editionDate: parseEdition(values.edition, now),
    limit: parseWholeNumber("limit", values.limit, MAX_RADAR_TRIAGE_PER_RUN),
    isDryRun: values["dry-run"],
    isInspect: values.inspect,
    isHelp: values.help,
  };
}

export function parseDailyOptions(args: string[], now: Date = new Date()): DailyOptions {
  const { values } = parseArgs({
    args,
    options: {
      source: { type: "string", default: "all" },
      days: { type: "string" },
      edition: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  return {
    source: parseFeed("source", values.source),
    days: parseDays(values.days),
    editionDate: parseEdition(values.edition, now),
    isDryRun: values["dry-run"],
    isHelp: values.help,
  };
}
