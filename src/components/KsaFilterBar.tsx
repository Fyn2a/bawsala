"use client";

import {
  KSA_DEFAULTS,
  KSA_RANGES,
  KSA_SCOPES,
  ksaHref,
  PUBLICATION_STATUS_LABELS,
  type KsaParams,
  type KsaRange,
  type KsaScope,
} from "@/lib/search-params";

import { FilterSelect, PillarButtons, useUrlFilters } from "./filter-controls";

const SCOPE_LABELS: Record<KsaScope, string> = { biotech: "Biotech pillars", all: "All life & health" };
const RANGE_LABELS: Record<KsaRange, string> = { "30d": "Last 30 days", "90d": "Last 90 days", all: "All time" };

export function KsaFilterBar({ params }: { params: KsaParams }) {
  const [current, setParams] = useUrlFilters(params, ksaHref);
  // Any change produces a different list, so it starts again from the first page.
  const update = (changes: Partial<KsaParams>) => setParams({ ...changes, page: KSA_DEFAULTS.page });
  return (
    <div className="filters">
      <div className="wrap tracker-filters">
        <div className="filter-group" role="group" aria-label="Scope">
          {KSA_SCOPES.map((scope) => (
            <button
              key={scope}
              type="button"
              aria-pressed={current.scope === scope}
              onClick={() => update({ scope })}
            >
              {SCOPE_LABELS[scope]}
            </button>
          ))}
        </div>
        <PillarButtons value={current.pillar} onChange={(pillar) => update({ pillar })} />
        <FilterSelect
          label="Status"
          labels={PUBLICATION_STATUS_LABELS}
          value={current.status}
          onChange={(status) => update({ status })}
        />
        <label className="filter-select filter-range">
          <select
            aria-label="Timeframe"
            value={current.range}
            onChange={(event) => update({ range: event.target.value as KsaRange })}
          >
            {KSA_RANGES.map((range) => (
              <option key={range} value={range}>
                {RANGE_LABELS[range]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
