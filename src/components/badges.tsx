import type { InstitutionBadge } from "@/lib/queries";
import { codeHostLabel, PUBLICATION_STATUS_LABELS } from "@/lib/search-params";
import { MAX_KSA_RELEVANCE_SCORE, type PublicationStatus } from "@/lib/types";

export function StatusBadge({ status }: { status: PublicationStatus }) {
  return <span className={`badge badge-${status}`}>{PUBLICATION_STATUS_LABELS[status]}</span>;
}

export function CodeBadge({ codeUrls }: { codeUrls: string[] }) {
  return codeUrls.length > 0 ? <span className="badge badge-code">{codeHostLabel(codeUrls[0])}</span> : null;
}

export function InstitutionBadges({ institutions }: { institutions: InstitutionBadge[] }) {
  if (institutions.length === 0) {
    return null;
  }
  return (
    <ul className="institutions" aria-label="Saudi institutions">
      {institutions.map(({ slug, shortName, fullName }) => (
        <li key={slug} className="badge badge-institution" title={fullName}>
          {shortName}
        </li>
      ))}
    </ul>
  );
}

export function Chips({ labels, hiddenCount = 0 }: { labels: string[]; hiddenCount?: number }) {
  return (
    <ul className="chips">
      {labels.map((label, index) => (
        <li key={`${index}-${label}`} className="chip">
          {label}
        </li>
      ))}
      {hiddenCount > 0 && <li className="chip">+{hiddenCount} more</li>}
    </ul>
  );
}

/** "KSA relevance", the score bars (decorative) and the score as text. */
export function RelevanceHeading({ score, as: Heading }: { score: number; as: "h2" | "h3" }) {
  return (
    <Heading className="note-heading">
      KSA relevance{" "}
      <span className="meter" aria-hidden="true">
        {Array.from({ length: MAX_KSA_RELEVANCE_SCORE }, (_, index) => (
          <i key={index} className={index < score ? "on" : undefined} />
        ))}
      </span>
      {score}/{MAX_KSA_RELEVANCE_SCORE}
    </Heading>
  );
}
