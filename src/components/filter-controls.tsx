"use client";

import { useRouter } from "next/navigation";
import { startTransition, useOptimistic } from "react";

import { PILLAR_LABELS } from "@/lib/search-params";
import type { Pillar } from "@/lib/types";

/**
 * Filter state that lives in the URL. A change shows on the control at once, while the server
 * renders the new list.
 */
export function useUrlFilters<P>(params: P, toHref: (params: P) => string) {
  const router = useRouter();
  const [current, setCurrent] = useOptimistic(params);
  const update = (changes: Partial<P>) =>
    startTransition(() => {
      const next = { ...current, ...changes };
      setCurrent(next);
      router.push(toHref(next), { scroll: false });
    });
  return [current, update] as const;
}

type PillarButtonsProps = {
  value: Pillar | undefined;
  counts?: Record<"all" | Pillar, number>;
  onChange: (pillar: Pillar | undefined) => void;
};

export function PillarButtons({ value, counts, onChange }: PillarButtonsProps) {
  const options = [["all", "All pillars"], ...Object.entries(PILLAR_LABELS)] as Array<["all" | Pillar, string]>;
  return (
    <div className="filter-group" role="group" aria-label="Pillar">
      {options.map(([option, label]) => {
        const pillar = option === "all" ? undefined : option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={value === pillar}
            // Without this, Chromium runs the two together and announces "Genomics2".
            aria-label={counts && `${label} ${counts[option]}`}
            onClick={() => onChange(pillar)}
          >
            {label}{" "}
            {counts && <span className="filter-count">{counts[option]}</span>}
          </button>
        );
      })}
    </div>
  );
}

type FilterSelectProps<T extends string> = {
  label: string;
  labels: Record<T, string>;
  counts?: Record<"all" | T, number>;
  value: T | undefined;
  onChange: (value: T | undefined) => void;
};

/** A dropdown whose first option, "All", clears the filter. */
export function FilterSelect<T extends string>({ label, labels, counts, value, onChange }: FilterSelectProps<T>) {
  const withCount = (text: string, option: "all" | T) => (counts ? `${text} (${counts[option]})` : text);
  return (
    <label className="filter-select">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(event) => onChange((event.target.value || undefined) as T | undefined)}>
        <option value="">{withCount("All", "all")}</option>
        {(Object.keys(labels) as T[]).map((option) => (
          <option key={option} value={option}>
            {withCount(labels[option], option)}
          </option>
        ))}
      </select>
    </label>
  );
}
