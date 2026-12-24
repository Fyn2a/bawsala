"use client";

import type { ApproachCounts, PillarCounts, StatusCounts } from "@/lib/queries";
import { APPROACH_LABELS, PUBLICATION_STATUS_LABELS, radarHref, type RadarParams } from "@/lib/search-params";

import { FilterSelect, PillarButtons, useUrlFilters } from "./filter-controls";

type RadarFilterBarProps = {
  params: RadarParams;
  pillarCounts: PillarCounts;
  approachCounts: ApproachCounts;
  statusCounts: StatusCounts;
};

export function RadarFilterBar({ params, pillarCounts, approachCounts, statusCounts }: RadarFilterBarProps) {
  const [current, update] = useUrlFilters(params, radarHref);
  return (
    <div className="filters">
      <div className="wrap">
        <PillarButtons value={current.pillar} counts={pillarCounts} onChange={(pillar) => update({ pillar })} />
        <FilterSelect
          label="Approach"
          labels={APPROACH_LABELS}
          counts={approachCounts}
          value={current.approach}
          onChange={(approach) => update({ approach })}
        />
        <FilterSelect
          label="Status"
          labels={PUBLICATION_STATUS_LABELS}
          counts={statusCounts}
          value={current.status}
          onChange={(status) => update({ status })}
        />
        <button
          type="button"
          className="filter-switch"
          role="switch"
          aria-checked={current.code}
          onClick={() => update({ code: !current.code })}
        >
          <i />
          Has code / GitHub
        </button>
      </div>
    </div>
  );
}
