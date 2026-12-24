"use client";

import { useEffect, useRef } from "react";

import { SEARCH_QUERY_MAX_LENGTH } from "@/lib/search-params";

/** Follows the URL when the search changes elsewhere, such as "Clear filters", without losing focus. */
export function SearchInput({ q = "" }: { q?: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) {
      input.current.value = q;
    }
  }, [q]);
  return (
    <input
      ref={input}
      type="search"
      name="q"
      defaultValue={q}
      maxLength={SEARCH_QUERY_MAX_LENGTH}
      placeholder="Search titles and abstracts"
      aria-label="Search titles and abstracts"
    />
  );
}
