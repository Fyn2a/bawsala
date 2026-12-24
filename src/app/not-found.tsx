import type { Metadata } from "next";
import Link from "next/link";

import { Masthead } from "@/components/Masthead";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <Masthead />
      <main className="wrap empty">
        <h1>Page not found</h1>
        <p>The link may be wrong, or the paper may have been removed.</p>
        <div className="empty-actions">
          <Link className="button-filled" href="/">
            Daily Radar
          </Link>
          <Link href="/ksa-tracker">KSA Research Tracker</Link>
        </div>
      </main>
    </>
  );
}
