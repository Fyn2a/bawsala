import Link from "next/link";
import { connection } from "next/server";

import { LavenderSprigs } from "@/components/LavenderSprigs";
import { Masthead } from "@/components/Masthead";
import { PaperCard } from "@/components/PaperCard";
import { RadarFilterBar } from "@/components/RadarFilterBar";
import { getDailyRadarFeed, type DailyRadarFeed } from "@/lib/queries";
import {
  formatDisplayDate,
  formatEditionSummary,
  hasActiveRadarFilters,
  parseRadarParams,
  radarHref,
  type RadarParams,
} from "@/lib/search-params";

function heading({ mode, activeEditionDate }: DailyRadarFeed): string {
  if (mode === "search") {
    return "Search results";
  }
  if (mode === "window") {
    return "Latest 7 days";
  }
  return activeEditionDate ? formatDisplayDate(activeEditionDate) : "Daily Radar";
}

function summary(feed: DailyRadarFeed, q: string | undefined): string {
  if (feed.mode === "search") {
    const { matchCount } = feed;
    return `${matchCount} ${matchCount === 1 ? "paper" : "papers"} from every edition for “${q}”.`;
  }
  return formatEditionSummary(feed.editionTotalCount, feed.editionKsaCount, feed.editionCodeCount);
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
      <path
        d={direction === "left" ? "M6.5 1.5 3 5l3.5 3.5" : "M3.5 1.5 7 5 3.5 8.5"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Prev or Next: a link to that edition, or a disabled button when there is none. */
function EditionStep({ step, date, params }: { step: "prev" | "next"; date: string | null; params: RadarParams }) {
  const label = step === "prev" ? "Previous edition" : "Next edition";
  const content =
    step === "prev" ? (
      <>
        <Chevron direction="left" />
        Prev
      </>
    ) : (
      <>
        Next
        <Chevron direction="right" />
      </>
    );
  return date ? (
    <Link className="edition-button" href={radarHref({ ...params, date })} aria-label={label} scroll={false}>
      {content}
    </Link>
  ) : (
    <button type="button" className="edition-button" aria-label={label} disabled>
      {content}
    </button>
  );
}

function EmptyFeed({ feed, params }: { feed: DailyRadarFeed; params: RadarParams }) {
  if (feed.latestEditionDate === null) {
    return (
      <div className="empty">
        <h2>No editions yet</h2>
        <p>The first Daily Radar edition has not been published.</p>
      </div>
    );
  }
  if (!hasActiveRadarFilters(params)) {
    return (
      <div className="empty">
        <h2>No edition on this date</h2>
        <p>Use Prev and Next to reach the nearest editions.</p>
        <div className="empty-actions">
          <Link className="button-filled" href="/">
            Latest edition
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="empty">
      <h2>No papers match these filters</h2>
      <p>Clear the filters, or look across the latest 7 days.</p>
      <div className="empty-actions">
        <Link className="button-filled" href={radarHref({ date: params.date, window: params.window })}>
          Clear filters
        </Link>
        {feed.mode !== "window" && (
          <Link href={radarHref({ ...params, q: undefined, window: "7d" })}>Latest 7 days</Link>
        )}
      </div>
    </div>
  );
}

export default async function DailyRadarPage({ searchParams }: PageProps<"/">) {
  // Reads the database on every request, never at build time.
  await connection();
  const params = parseRadarParams(await searchParams);
  const feed = await getDailyRadarFeed(params);
  const { items, matchCount, editionTotalCount } = feed;
  const inWindow = feed.mode === "window";
  // A search is not an edition, and its results can be too many to draw.
  const showSprigs = items.length > 0 && feed.mode !== "search";
  // Search spans every edition, so leaving it for the 7-day view drops the query.
  const windowHref = radarHref({ ...params, date: undefined, q: undefined, window: inWindow ? undefined : "7d" });

  return (
    <>
      <Masthead
        current="/"
        q={params.q}
        keep={{
          pillar: params.pillar,
          approach: params.approach,
          status: params.status,
          code: params.code ? "1" : undefined,
        }}
      >
        <div className="wrap edition">
          <div className="edition-text">
            <h1>{heading(feed)}</h1>
            <p className="masthead-summary">{summary(feed, params.q)}</p>
            <div className="edition-controls">
              <EditionStep step="prev" date={feed.prevEditionDate} params={params} />
              <EditionStep step="next" date={feed.nextEditionDate} params={params} />
              <Link
                className="edition-button edition-range"
                href={windowHref}
                aria-current={inWindow ? "true" : undefined}
                scroll={false}
              >
                Latest 7 days
              </Link>
              {showSprigs && (
                <p className="sprig-key">
                  One sprig per paper. More buds mean higher KSA relevance; open buds are preprints.
                </p>
              )}
            </div>
          </div>
          {showSprigs && <LavenderSprigs items={items} />}
        </div>
      </Masthead>
      <RadarFilterBar
        params={params}
        pillarCounts={feed.pillarCounts}
        approachCounts={feed.approachCounts}
        statusCounts={feed.statusCounts}
      />
      <main className="wrap">
        {items.length > 0 && hasActiveRadarFilters(params) && (
          <p className="results">
            {matchCount > items.length
              ? `Showing the ${items.length} most KSA-relevant of ${matchCount} matching papers. Add a word or filter to narrow them.`
              : `Showing ${items.length} of ${editionTotalCount} papers`}
            <Link href={radarHref({ date: params.date, window: params.window })} scroll={false}>
              Clear filters
            </Link>
          </p>
        )}
        {items.map((paper, index) => (
          <PaperCard key={paper.id} paper={paper} lead={index === 0} />
        ))}
        {items.length === 0 && <EmptyFeed feed={feed} params={params} />}
      </main>
    </>
  );
}
