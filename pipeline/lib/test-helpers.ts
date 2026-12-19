import { readFileSync } from "node:fs";

import type { RawPaper } from "./types";

/** Reads a trimmed recording of a real API response from pipeline/fixtures. */
export function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
}

type Reply = string | { status: number; headers?: Record<string, string>; body?: string } | Error;

/**
 * An offline stand-in for fetch and sleep that records every call in order.
 * `reply` receives the URL and the zero-based request number.
 */
export function createFakeNetwork(reply: (url: URL, index: number) => Reply) {
  const requests: URL[] = [];
  const sleeps: number[] = [];
  const events: string[] = [];

  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    requests.push(url);
    events.push("request");
    const result = reply(url, requests.length - 1);
    if (result instanceof Error) {
      throw result;
    }
    return typeof result === "string"
      ? new Response(result)
      : new Response(result.body ?? null, { status: result.status, headers: result.headers });
  }) as typeof fetch;

  const sleepImpl = async (ms: number): Promise<void> => {
    sleeps.push(ms);
    events.push(`sleep ${ms}`);
  };

  return { fetchImpl, sleepImpl, requests, sleeps, events };
}

export function words(count: number): string {
  return Array.from({ length: count }, (_, index) => `word${index}`).join(" ");
}

export function makePaper(overrides: Partial<RawPaper> = {}): RawPaper {
  return {
    primarySource: "biorxiv",
    sourceId: "10.1101/2026.01.01.000001",
    doi: "10.1101/2026.01.01.000001",
    title: "Drought tolerance loci in Arabian date palm cultivars",
    abstract: words(100),
    authors: [{ name: "A. Researcher" }],
    journalOrServer: "bioRxiv",
    publishedAt: "2026-12-18",
    publicationStatus: "preprint",
    publishedDoi: null,
    sourceUrl: "https://www.biorxiv.org/content/10.1101/2026.01.01.000001v1",
    codeUrls: [],
    ...overrides,
  };
}
