import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  normalizeAnalysisOutput,
  paperAnalysisOutputSchema,
  toResponseJsonSchema,
  triageOutputSchema,
} from "./schemas";
import { makeAnalysis, makeTriage } from "./test-helpers";

describe("triageOutputSchema", () => {
  it("accepts zero to two pillars", () => {
    assert.ok(triageOutputSchema.safeParse(makeTriage()).success);
    assert.ok(triageOutputSchema.safeParse(makeTriage({ pillars: [] })).success);
  });

  it("rejects values outside the contract", () => {
    for (const bad of [
      { pillars: ["genomics", "vaccines", "desert_agbio"] },
      { pillars: ["oncology"] },
      { ksa_relevance_score: 0 },
      { ksa_relevance_score: 6 },
      { ksa_relevance_score: 3.5 },
      { scientific_significance_score: 6 },
      { one_line_reason: "  " },
      { one_line_reason: "x".repeat(241) },
    ]) {
      const result = triageOutputSchema.safeParse({ ...makeTriage(), ...bad });
      assert.equal(result.success, false, JSON.stringify(bad));
    }
  });
});

describe("paperAnalysisOutputSchema", () => {
  it("requires one or two pillars and non-empty text", () => {
    assert.ok(paperAnalysisOutputSchema.safeParse(makeAnalysis()).success);
    for (const bad of [{ pillars: [] }, { summary_what_found: " " }, { approach_type: "in_silico" }]) {
      const result = paperAnalysisOutputSchema.safeParse({ ...makeAnalysis(), ...bad });
      assert.equal(result.success, false, JSON.stringify(bad));
    }
  });
});

describe("toResponseJsonSchema", () => {
  it("produces a plain object schema without the dialect marker", () => {
    for (const schema of [triageOutputSchema, paperAnalysisOutputSchema]) {
      const json = toResponseJsonSchema(schema);
      assert.equal(json.type, "object");
      assert.equal("$schema" in json, false);
      assert.deepEqual(json.required, Object.keys(schema.shape));
    }
  });

  it("never asks the model for code links", () => {
    assert.doesNotMatch(JSON.stringify(toResponseJsonSchema(paperAnalysisOutputSchema)), /url/i);
  });
});

describe("normalizeAnalysisOutput", () => {
  const normalizeMethods = (methods: ReturnType<typeof makeAnalysis>["methods_and_tools"]) =>
    normalizeAnalysisOutput(makeAnalysis({ methods_and_tools: methods })).methods_and_tools;
  const nothingStated = { experimental_methods: [], ai_models_tools: [], stated_in_abstract: false };

  it("removes duplicates and blanks, keeping the order", () => {
    const output = normalizeAnalysisOutput(
      makeAnalysis({
        pillars: ["vaccines", "vaccines"],
        methods_and_tools: {
          experimental_methods: [" GWAS ", "", "qPCR", "GWAS"],
          ai_models_tools: ["  "],
          stated_in_abstract: true,
        },
      }),
    );
    assert.deepEqual(output.pillars, ["vaccines"]);
    assert.deepEqual(output.methods_and_tools, {
      experimental_methods: ["GWAS", "qPCR"],
      ai_models_tools: [],
      stated_in_abstract: true,
    });
  });

  it("says nothing was stated when both lists are empty", () => {
    assert.deepEqual(
      normalizeMethods({ experimental_methods: [" "], ai_models_tools: [], stated_in_abstract: true }),
      nothingStated,
    );
  });

  it("drops methods that the model admits were not stated", () => {
    assert.deepEqual(
      normalizeMethods({ experimental_methods: ["PCR"], ai_models_tools: ["BLAST"], stated_in_abstract: false }),
      nothingStated,
    );
  });
});
