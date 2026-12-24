import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { KsaFilterBar } from "@/components/KsaFilterBar";
import { Masthead } from "@/components/Masthead";
import { PaperCard } from "@/components/PaperCard";
import { getKsaTrackerFeed, KSA_PAGE_SIZE, type InstitutionStat } from "@/lib/queries";
import { hasActiveKsaFilters, KSA_DEFAULTS, ksaHref, parseKsaParams, type KsaParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "KSA Research Tracker" };

/** Links to the institution's papers, or back to all institutions when it is already chosen. */
function StatCard({ stat, params }: { stat: InstitutionStat; params: KsaParams }) {
  const active = params.institution === stat.slug;
  return (
    <Link
      className="stat-card"
      href={ksaHref({ ...params, institution: active ? undefined : stat.slug, page: 1 })}
      aria-current={active ? "true" : undefined}
      title={stat.fullName}
      scroll={false}
    >
      <span className="stat-name">{stat.shortName}</span>
      <span className="stat-count">{params.scope === "biotech" ? stat.biotechCount : stat.totalCount}</span>
      <span className="stat-detail">
        {stat.biotechCount} biotech · {stat.totalCount} total (30d)
      </span>
    </Link>
  );
}

export default async function KsaTrackerPage({ searchParams }: PageProps<"/ksa-tracker">) {
  // Reads the database on every request, never at build time.
  await connection();
  const params = parseKsaParams(await searchParams);
  const { items, totalCount, page, totalPages, institutionStats } = await getKsaTrackerFeed(params);
  const firstShown = (page - 1) * KSA_PAGE_SIZE + 1;
  const filtered = hasActiveKsaFilters(params);
  const clearHref = ksaHref({ scope: params.scope, range: params.range });

  return (
    <>
      <Masthead
        current="/ksa-tracker"
        q={params.q}
        keep={{
          institution: params.institution,
          scope: params.scope === KSA_DEFAULTS.scope ? undefined : params.scope,
          pillar: params.pillar,
          status: params.status,
          range: params.range === KSA_DEFAULTS.range ? undefined : params.range,
        }}
      >
        <div className="wrap tracker-head">
          <h1>KSA Research Tracker</h1>
          <p className="masthead-summary">
            Life-science papers from KAUST, KFSH&amp;RC, KSU and KAIMRC, tracked through OpenAlex.
          </p>
          <div className="stat-cards">
            {institutionStats.map((stat) => (
              <StatCard key={stat.slug} stat={stat} params={params} />
            ))}
          </div>
        </div>
      </Masthead>
      <KsaFilterBar params={params} />
      <main className="wrap">
        {items.length > 0 && (
          <p className="results">
            Showing {firstShown}–{firstShown + items.length - 1} of {totalCount}{" "}
            {totalCount === 1 ? "paper" : "papers"}
            {filtered && (
              <Link href={clearHref} scroll={false}>
                Clear filters
              </Link>
            )}
          </p>
        )}
        {items.map((paper) => (
          <PaperCard key={paper.id} paper={paper} />
        ))}
        {items.length === 0 && (
          <div className="empty">
            <h2>{filtered ? "No papers match these filters" : "No papers in this view"}</h2>
            <p>{filtered ? "Clear the filters, or widen the view." : "Try a longer timeframe or a wider scope."}</p>
            <div className="empty-actions">
              {filtered && (
                <Link className="button-filled" href={clearHref}>
                  Clear filters
                </Link>
              )}
              {params.range !== "all" && <Link href={ksaHref({ ...params, range: "all", page: 1 })}>All time</Link>}
              {params.scope !== "all" && (
                <Link href={ksaHref({ ...params, scope: "all", page: 1 })}>All life &amp; health</Link>
              )}
            </div>
          </div>
        )}
        {totalPages > 1 && (
          <nav className="pagination" aria-label="Pages">
            {page > 1 && (
              <Link rel="prev" href={ksaHref({ ...params, page: page - 1 })}>
                ← Previous
              </Link>
            )}
            <span>
              Page {page} of {totalPages}
            </span>
            {page < totalPages && (
              <Link rel="next" href={ksaHref({ ...params, page: page + 1 })}>
                Next →
              </Link>
            )}
          </nav>
        )}
      </main>
    </>
  );
}
