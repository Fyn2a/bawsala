import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Pillar } from "../../src/lib/types";
import {
  compareCandidates,
  compositeScore,
  isKsaBiotechQualified,
  isRadarEligible,
  selectDailyEdition,
  type RankableCandidate,
} from "./selector";
import { makeCandidate, makeTriage } from "./test-helpers";

const ids = (candidates: readonly RankableCandidate[]) => candidates.map(({ paperId }) => paperId);
const many = (count: number, pillar: Pillar, score = 4) =>
  Array.from({ length: count }, (_, index) =>
    makeCandidate(`${pillar}-${index}`, { pillars: [pillar], ksa_relevance_score: score }),
  );

describe("eligibility", () => {
  it("needs biotech relevance, a pillar and a score of at least 3, in both feeds", () => {
    for (const isEligible of [isRadarEligible, isKsaBiotechQualified]) {
      assert.equal(isEligible(makeTriage({ ksa_relevance_score: 3 })), true);
      assert.equal(isEligible(makeTriage({ ksa_relevance_score: 2 })), false);
      assert.equal(isEligible(makeTriage({ pillars: [] })), false);
      assert.equal(isEligible(makeTriage({ is_biotech_relevant: false })), false);
    }
  });
});

describe("ranking", () => {
  it("applies the weights and both boosts", () => {
    const scores = { ksa_relevance_score: 4, scientific_significance_score: 3 };
    assert.equal(compositeScore(makeCandidate("a", scores)), 3.55);
    assert.equal(compositeScore(makeCandidate("a", scores, { isKsaAuthored: true })), 3.7);
    assert.equal(compositeScore(makeCandidate("a", scores, { hasCodeUrls: true })), 3.65);
    assert.equal(compositeScore(makeCandidate("a", scores, { isKsaAuthored: true, hasCodeUrls: true })), 3.8);
  });

  it("breaks ties by KSA relevance, then date, then paper ID", () => {
    // 0.55 x 4 + 0.45 x 3 equals 0.55 x 3 + 0.45 x 4 + 0.10: equal scores, different relevance.
    const relevant = makeCandidate("z", { ksa_relevance_score: 4, scientific_significance_score: 3 });
    const withCode = makeCandidate(
      "a",
      { ksa_relevance_score: 3, scientific_significance_score: 4 },
      { hasCodeUrls: true },
    );
    assert.equal(compositeScore(relevant), compositeScore(withCode));
    const older = makeCandidate("b", {}, { publishedAt: "2026-12-01" });
    const newer = makeCandidate("c", {}, { publishedAt: "2026-12-02" });
    const sameDay = makeCandidate("d", {}, { publishedAt: "2026-12-02" });

    assert.deepEqual(ids([withCode, relevant].sort(compareCandidates)), ["z", "a"]);
    assert.deepEqual(ids([older, sameDay, newer].sort(compareCandidates)), ["c", "d", "b"]);
  });
});

describe("selectDailyEdition", () => {
  it("takes at most 4 papers per primary pillar and returns the rest as rejected", () => {
    const { selected, rejected } = selectDailyEdition([...many(9, "genomics", 5), ...many(2, "vaccines", 3)]);
    assert.equal(selected.filter(({ triage }) => triage.pillars[0] === "genomics").length, 4);
    assert.equal(selected.filter(({ triage }) => triage.pillars[0] === "vaccines").length, 2);
    assert.equal(rejected.length, 5);
  });

  it("counts only the primary pillar", () => {
    const secondary = Array.from({ length: 3 }, (_, index) =>
      makeCandidate(`v-${index}`, { pillars: ["vaccines", "genomics"] }),
    );
    assert.equal(selectDailyEdition([...many(4, "genomics"), ...secondary]).selected.length, 7);
  });

  it("stops at 12 papers", () => {
    const all = (["genomics", "biomanufacturing", "vaccines", "desert_agbio"] as const).flatMap((pillar) =>
      many(4, pillar),
    );
    const { selected, rejected } = selectDailyEdition(all);
    assert.deepEqual([selected.length, rejected.length], [12, 4]);
  });

  it("does not pad a quiet day", () => {
    const { selected, rejected } = selectDailyEdition([
      makeCandidate("good"),
      makeCandidate("low", { ksa_relevance_score: 2, scientific_significance_score: 5 }),
      makeCandidate("off-pillar", { pillars: [], ksa_relevance_score: 5 }),
    ]);
    assert.deepEqual(ids(selected), ["good"]);
    assert.equal(rejected.length, 2);
    assert.deepEqual(selectDailyEdition([]), { selected: [], rejected: [] });
  });

  it("counts papers already in the edition against both caps", () => {
    const existingPrimaryPillars: Pillar[] = ["genomics", "genomics", "genomics"];
    const candidates = [...many(3, "genomics"), ...many(3, "vaccines")];
    assert.deepEqual(ids(selectDailyEdition(candidates, { existingPrimaryPillars }).selected), [
      "genomics-0",
      "vaccines-0",
      "vaccines-1",
      "vaccines-2",
    ]);
    assert.equal(selectDailyEdition(candidates, { existingPrimaryPillars, maxSelected: 4 }).selected.length, 1);
  });

  it("leaves its input in place", () => {
    const candidates = [makeCandidate("b"), makeCandidate("a")];
    selectDailyEdition(candidates);
    assert.deepEqual(ids(candidates), ["b", "a"]);
  });
});
