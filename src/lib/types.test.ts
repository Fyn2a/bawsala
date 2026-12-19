import assert from "node:assert/strict";
import { describe, it } from "node:test";

import institutionsJson from "../db/seed-data/institutions.json";
import {
  institutionSeedListSchema,
  institutionSeedSchema,
  KSA_INSTITUTION_SLUGS,
  ksaRelevanceScoreSchema,
  methodsAndToolsSchema,
  paperAuthorSchema,
  pillarSchema,
  pipelineRunStatusSchema,
} from "./types";

describe("institution seed data", () => {
  it("is valid and covers every tracked institution exactly once", () => {
    const institutions = institutionSeedListSchema.parse(institutionsJson);
    assert.deepEqual(
      institutions.map(({ slug }) => slug).sort(),
      [...KSA_INSTITUTION_SLUGS].sort(),
    );
    assert.equal(new Set(institutions.map(({ rorId }) => rorId)).size, institutions.length);
  });

  it("rejects an unknown slug and a bare ROR ID", () => {
    const valid = institutionsJson[0];
    assert.equal(institutionSeedSchema.safeParse({ ...valid, slug: "other" }).success, false);
    assert.equal(institutionSeedSchema.safeParse({ ...valid, rorId: "01q3tbs38" }).success, false);
  });
});

describe("domain schemas", () => {
  it("accepts only integer relevance scores from 1 to 5", () => {
    for (const score of [1, 2, 3, 4, 5]) {
      assert.equal(ksaRelevanceScoreSchema.safeParse(score).success, true);
    }
    for (const score of [0, 6, 3.5, "3", null]) {
      assert.equal(ksaRelevanceScoreSchema.safeParse(score).success, false);
    }
  });

  it("rejects pillars outside the four tracked ones", () => {
    assert.equal(pillarSchema.safeParse("desert_agbio").success, true);
    assert.equal(pillarSchema.safeParse("oncology").success, false);
  });

  it("accepts every pipeline run status, including running", () => {
    for (const status of ["running", "success", "partial", "failed"]) {
      assert.equal(pipelineRunStatusSchema.safeParse(status).success, true);
    }
    assert.equal(pipelineRunStatusSchema.safeParse("queued").success, false);
  });

  it("allows authors without an affiliation but not without a name", () => {
    assert.equal(paperAuthorSchema.safeParse({ name: "A. Researcher" }).success, true);
    assert.equal(paperAuthorSchema.safeParse({ name: "  " }).success, false);
  });

  it("requires the stated_in_abstract flag even when both lists are empty", () => {
    const lists = { experimental_methods: [], ai_models_tools: [] };
    assert.equal(methodsAndToolsSchema.safeParse({ ...lists, stated_in_abstract: false }).success, true);
    assert.equal(methodsAndToolsSchema.safeParse(lists).success, false);
  });
});
