import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { Chips, InstitutionBadges, RelevanceHeading, StatusBadge } from "@/components/badges";
import { ExternalLink } from "@/components/ExternalLink";
import { Masthead } from "@/components/Masthead";
import { getPaperById, type AnalysisSummary, type PaperDetail } from "@/lib/queries";
import {
  APPROACH_LABELS,
  codeHostLabel,
  doiUrl,
  formatDisplayDate,
  PILLAR_LABELS,
  radarHref,
  SOURCE_LABELS,
} from "@/lib/search-params";

/** The pipeline stores at most this many authors, so a full list may have been cut. */
const MAX_AUTHORS = 10;

/** Shared by the metadata and the page, so each request reads the paper once. */
const loadPaper = cache(async (id: string) => {
  await connection();
  return getPaperById(id);
});

export async function generateMetadata({ params }: PageProps<"/papers/[id]">): Promise<Metadata> {
  const paper = await loadPaper((await params).id);
  return { title: paper?.title ?? "Paper not found" };
}

function PreprintBanner({ publishedDoi }: { publishedDoi: string | null }) {
  return (
    <p className="preprint-banner" role="note">
      Preprint — This manuscript has not completed peer review.
      {publishedDoi && (
        <ExternalLink href={doiUrl(publishedDoi)} arrow>
          Peer-reviewed version published
        </ExternalLink>
      )}
    </p>
  );
}

function PaperHeader({ paper, analysis }: { paper: PaperDetail; analysis: AnalysisSummary | null }) {
  const authors = paper.authors.slice(0, MAX_AUTHORS).map(({ name }) => name).join(", ");
  return (
    <header>
      <div className="brief-tags">
        <StatusBadge status={paper.publicationStatus} />
        {analysis?.approachType && <span>{APPROACH_LABELS[analysis.approachType]}</span>}
        {analysis?.pillars.map((pillar) => (
          <span key={pillar}>{PILLAR_LABELS[pillar]}</span>
        ))}
        <InstitutionBadges institutions={paper.ksaInstitutions} />
      </div>
      <h1>{paper.title}</h1>
      <p className="brief-source">
        <strong>{paper.journalOrServer}</strong> ·{" "}
        <time dateTime={paper.publishedAt}>{formatDisplayDate(paper.publishedAt)}</time>
        {paper.doi && (
          <>
            {" "}
            · <ExternalLink href={doiUrl(paper.doi)}>https://doi.org/{paper.doi}</ExternalLink>
          </>
        )}
      </p>
      {authors && (
        <p className="brief-authors">
          {authors}
          {paper.authors.length >= MAX_AUTHORS && ", et al."}
        </p>
      )}
      <ExternalLink className="button-filled" href={paper.sourceUrl} arrow>
        Read original paper
      </ExternalLink>
    </header>
  );
}

function CodeLinks({ codeUrls }: { codeUrls: string[] }) {
  return (
    <>
      <h3>Code and repositories</h3>
      {codeUrls.length > 0 ? (
        <ul className="code-links">
          {codeUrls.map((url) => (
            <li key={url}>
              {codeHostLabel(url)}: <ExternalLink href={url}>{url.replace(/^https?:\/\//, "")}</ExternalLink>
            </li>
          ))}
        </ul>
      ) : (
        <p>No public code link was found for this paper.</p>
      )}
    </>
  );
}

function Brief({ analysis, codeUrls }: { analysis: AnalysisSummary; codeUrls: string[] }) {
  const { methodsAndTools } = analysis;
  const experimental = methodsAndTools?.experimental_methods ?? [];
  const computational = methodsAndTools?.ai_models_tools ?? [];
  return (
    <>
      <section className="brief-section">
        <h2>What was found and why it matters</h2>
        <h3>What was found</h3>
        <p className="brief-prose lead-prose">{analysis.summaryWhatFound}</p>
        {analysis.summaryWhyMatters && (
          <>
            <h3>Why it matters</h3>
            <p className="brief-prose">{analysis.summaryWhyMatters}</p>
          </>
        )}
      </section>
      <section className="brief-section">
        <h2>Experimental methods, AI models and code</h2>
        {!methodsAndTools?.stated_in_abstract && (
          <p className="brief-prose">
            Detailed experimental methods were not stated in the abstract—refer to the full paper.
          </p>
        )}
        {experimental.length > 0 && (
          <>
            <h3>Experimental methods</h3>
            <Chips labels={experimental} />
          </>
        )}
        {computational.length > 0 && (
          <>
            <h3>AI models and computational tools</h3>
            <Chips labels={computational} />
          </>
        )}
        <CodeLinks codeUrls={codeUrls} />
      </section>
    </>
  );
}

export default async function PaperPage({ params }: PageProps<"/papers/[id]">) {
  const paper = await loadPaper((await params).id);
  if (!paper) {
    notFound();
  }
  // Triage alone (a rejected paper) is not a brief, so its score and reason are not shown.
  const analysis = paper.analysis?.summaryWhatFound ? paper.analysis : null;

  return (
    <>
      <Masthead />
      <main className="wrap">
        <nav className="back-links" aria-label="Back">
          <Link href={radarHref({ date: analysis?.editionDate ?? undefined })}>← Daily Radar</Link>
          <span aria-hidden="true">·</span>
          <Link href="/ksa-tracker">KSA Research Tracker</Link>
        </nav>
        {paper.publicationStatus === "preprint" && <PreprintBanner publishedDoi={paper.publishedDoi} />}
        <div className="brief">
          <article>
            <PaperHeader paper={paper} analysis={analysis} />
            {analysis ? (
              <Brief analysis={analysis} codeUrls={paper.codeUrls} />
            ) : (
              <section className="brief-section">
                <h2>No AI brief for this paper</h2>
                <p className="brief-prose">Only its bibliographic record is available here.</p>
                {paper.codeUrls.length > 0 && <CodeLinks codeUrls={paper.codeUrls} />}
              </section>
            )}
            <section className="brief-section">
              {paper.abstract ? (
                <details>
                  <summary>Original abstract</summary>
                  <p className="brief-prose">{paper.abstract}</p>
                </details>
              ) : (
                <p>The source did not provide an abstract.</p>
              )}
              <p className="provenance">
                {analysis && `Analyzed with ${analysis.modelUsed} · Prompt ${analysis.promptVersion} · `}
                Source: {SOURCE_LABELS[paper.primarySource]}
              </p>
            </section>
          </article>
          {analysis && (
            <aside className="note" aria-label="Saudi biotech relevance">
              <RelevanceHeading as="h2" score={analysis.ksaRelevanceScore} />
              {analysis.ksaRelevanceReason && <p>{analysis.ksaRelevanceReason}</p>}
              {analysis.pillars.length > 0 && (
                <p className="note-pillars">{analysis.pillars.map((pillar) => PILLAR_LABELS[pillar]).join(" · ")}</p>
              )}
              <InstitutionBadges institutions={paper.ksaInstitutions} />
            </aside>
          )}
        </div>
      </main>
    </>
  );
}
