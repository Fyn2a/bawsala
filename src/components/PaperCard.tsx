import Link from "next/link";

import type { AnalysisSummary, KsaItem } from "@/lib/queries";
import {
  APPROACH_LABELS,
  codeHostLabel,
  formatAuthorByline,
  formatDisplayDate,
  PILLAR_LABELS,
} from "@/lib/search-params";

import { Chips, CodeBadge, InstitutionBadges, RelevanceHeading, StatusBadge } from "./badges";
import { ExternalLink } from "./ExternalLink";

const MAX_CHIPS = 4;

function PaperMeta({ paper, analysis }: { paper: KsaItem; analysis?: AnalysisSummary }) {
  const byline = formatAuthorByline(paper.authors);
  return (
    <div className="paper-meta">
      <StatusBadge status={paper.publicationStatus} />
      <strong>{paper.journalOrServer}</strong>
      <time dateTime={paper.publishedAt}>{formatDisplayDate(paper.publishedAt, "short")}</time>
      {byline && <div>{byline}</div>}
      {analysis && (
        <ul className="paper-tags">
          {analysis.approachType && <li>{APPROACH_LABELS[analysis.approachType]}</li>}
          {analysis.pillars.map((pillar) => (
            <li key={pillar}>{PILLAR_LABELS[pillar]}</li>
          ))}
        </ul>
      )}
      <CodeBadge codeUrls={paper.codeUrls} />
    </div>
  );
}

function OutboundLinks({ paper }: { paper: KsaItem }) {
  return (
    <>
      <ExternalLink href={paper.sourceUrl} arrow>
        Source
      </ExternalLink>
      {paper.codeUrls.length > 0 && (
        <ExternalLink href={paper.codeUrls[0]} arrow>
          {codeHostLabel(paper.codeUrls[0])}
        </ExternalLink>
      )}
    </>
  );
}

/** Bibliography only, for tracker papers that have no AI brief. */
function CompactPaperCard({ paper }: { paper: KsaItem }) {
  return (
    <article id={`paper-${paper.id}`} className="paper paper-compact">
      <PaperMeta paper={paper} />
      <div>
        <h2>
          <Link href={`/papers/${paper.id}`}>{paper.title}</Link>
        </h2>
        <div className="paper-links">
          <OutboundLinks paper={paper} />
        </div>
      </div>
      <InstitutionBadges institutions={paper.ksaInstitutions} />
    </article>
  );
}

/** The three-column Margin Notes card. `lead` enlarges it and adds "Why it matters". */
export function PaperCard({ paper, lead = false }: { paper: KsaItem; lead?: boolean }) {
  const { analysis } = paper;
  if (!analysis?.summaryWhatFound) {
    return <CompactPaperCard paper={paper} />;
  }
  const methods = [
    ...(analysis.methodsAndTools?.experimental_methods ?? []),
    ...(analysis.methodsAndTools?.ai_models_tools ?? []),
  ];

  return (
    <article id={`paper-${paper.id}`} className={lead ? "paper paper-lead" : "paper"}>
      <PaperMeta paper={paper} analysis={analysis} />
      <div>
        <h2>
          <Link href={`/papers/${paper.id}`}>{paper.title}</Link>
        </h2>
        <p className="paper-found">{analysis.summaryWhatFound}</p>
        {methods.length > 0 && (
          <Chips labels={methods.slice(0, MAX_CHIPS)} hiddenCount={methods.length - MAX_CHIPS} />
        )}
        <div className="paper-links">
          <Link className="button-filled" href={`/papers/${paper.id}`}>
            Full brief
          </Link>
          <OutboundLinks paper={paper} />
        </div>
      </div>
      <aside className="note" aria-label="KSA relevance">
        <RelevanceHeading as="h3" score={analysis.ksaRelevanceScore} />
        {analysis.ksaRelevanceReason && <p>{analysis.ksaRelevanceReason}</p>}
        <InstitutionBadges institutions={paper.ksaInstitutions} />
        {lead && analysis.summaryWhyMatters && (
          <div className="note-section">
            <h3 className="note-heading">Why it matters</h3>
            <p>{analysis.summaryWhyMatters}</p>
          </div>
        )}
      </aside>
    </article>
  );
}
