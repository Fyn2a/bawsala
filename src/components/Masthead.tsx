import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";

import { BawsalaLogo } from "./BawsalaLogo";
import { SearchInput } from "./SearchInput";

const ROUTES = [
  { path: "/", label: "Daily Radar" },
  { path: "/ksa-tracker", label: "KSA Research Tracker" },
] as const;

type MastheadProps = {
  /** The page being shown. Search submits to it, or to the Daily Radar when there is none. */
  current?: (typeof ROUTES)[number]["path"];
  q?: string;
  /** Active filters that a new search should keep. Undefined values are left out of the URL. */
  keep?: Record<string, string | undefined>;
  /** The page's own heading area, inside the lavender band. */
  children?: ReactNode;
};

export function Masthead({ current, q, keep = {}, children }: MastheadProps) {
  return (
    <header className="masthead">
      <div className="wrap top-bar">
        <Link className="brand" href="/">
          <BawsalaLogo />
        </Link>
        <nav className="main-nav" aria-label="Main">
          {ROUTES.map(({ path, label }) => (
            <Link key={path} href={path} aria-current={path === current ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <Form className="search" role="search" action={current ?? "/"}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M11 11l4 4M7 12.5A5.5 5.5 0 1 0 7 1.5a5.5 5.5 0 0 0 0 11Z"
              fill="none"
              stroke="#3A1B47"
              strokeWidth="1.6"
            />
          </svg>
          <SearchInput q={q} />
          {Object.entries(keep).map(([name, value]) =>
            value ? <input key={name} type="hidden" name={name} value={value} /> : null,
          )}
        </Form>
      </div>
      {children}
    </header>
  );
}
