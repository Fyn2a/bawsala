import type { ReactNode } from "react";

type ExternalLinkProps = {
  href: string;
  className?: string;
  /** Adds the small outward arrow after the text. */
  arrow?: boolean;
  children: ReactNode;
};

/** Every link that leaves the site. */
export function ExternalLink({ href, className, arrow = false, children }: ExternalLinkProps) {
  return (
    <a className={className} href={href} rel="noopener noreferrer">
      {children}
      {arrow && (
        <svg className="ext" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
          <path d="M2 8 8 2M3.2 2H8v4.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )}
    </a>
  );
}
