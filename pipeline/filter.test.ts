import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { filterRadarCandidates, isWorthAnalyzing } from "./filter";
import { matchTopic } from "./keywords";
import { makePaper, words } from "./lib/test-helpers";
import type { RawPaper } from "./lib/types";

function isKept(overrides: Partial<RawPaper>): boolean {
  return filterRadarCandidates([makePaper(overrides)]).kept.length === 1;
}

describe("abstract length", () => {
  it("requires at least 80 words", () => {
    assert.equal(isKept({ abstract: words(80) }), true);
    assert.equal(isKept({ abstract: words(79) }), false);
    assert.equal(isKept({ abstract: null }), false);
  });
});

describe("noise removal", () => {
  it("rejects non-research titles", () => {
    for (const title of [
      "Editorial: Genomics in the Gulf",
      "Letter to the Editor: vaccine uptake",
      "Comment on 'CRISPR editing of wheat'",
      "Erratum: Genome assembly of sorghum",
      "Corrigendum to: Genome assembly of sorghum",
      "Author Correction: Genome assembly of sorghum",
      "Retraction Note: Genome assembly of sorghum",
      "RETRACTED: Genome assembly of sorghum",
      "WITHDRAWN: Genome assembly of sorghum",
      "Book Review: The Genome",
      "Rare CFTR genome variant: a case report",
      "A case of a novel genome rearrangement",
      "CRISPR therapy for thalassemia: a case series",
      "Abstract Supplement: Drug Development.",
      "Vaccine Congress 2026: meeting abstracts",
      "Malaria vaccine in infants: study protocol for a randomized trial",
      "Protocol for single-cell RNA sequencing of date palm",
      "mRNA vaccine safety: a systematic review",
      "Vaccine efficacy in older adults: a meta-analysis",
    ]) {
      assert.equal(isKept({ title }), false, title);
    }
  });

  it("keeps research whose title only resembles noise", () => {
    for (const title of [
      "Correction of a CFTR mutation by prime editing",
      "Retraction of axons after CRISPR knockout",
      "Case-control exome study of sickle cell disease",
      "Genome-wide association meta-analysis of diabetes in Arab populations",
    ]) {
      assert.equal(isKept({ title }), true, title);
    }
  });

  it("rejects noise publication types in any letter case", () => {
    for (const type of [
      "Letter",
      "Editorial",
      "Comment",
      "Case Reports",
      "Published Erratum",
      "Retraction of Publication",
      "WITHDRAWN",
    ]) {
      const overrides = { primarySource: "pubmed", publicationTypes: ["Journal Article", type] } as const;
      assert.equal(isKept({ ...overrides, publicationTypes: [...overrides.publicationTypes] }), false, type);
    }
  });
});

describe("isWorthAnalyzing", () => {
  it("applies the length and title rules but no topic rule", () => {
    assert.equal(isWorthAnalyzing({ title: "Hippocampal place code in rats", abstract: words(80) }), true);
    assert.equal(isWorthAnalyzing({ title: "Hippocampal place code in rats", abstract: words(79) }), false);
    assert.equal(isWorthAnalyzing({ title: "Drought response", abstract: null }), false);
    assert.equal(isWorthAnalyzing({ title: "Drought response: a case report", abstract: words(80) }), false);
  });
});

describe("topic filter", () => {
  const offTopicTitle = "Hippocampal place code in freely moving rats";

  it("accepts a keyword in the title, or two of one topic in the abstract", () => {
    assert.equal(isKept({ title: "Drought response" }), true);
    assert.equal(isKept({ title: offTopicTitle, abstract: `${words(90)} drought halophyte` }), true);
    assert.equal(isKept({ title: offTopicTitle, abstract: `${words(90)} drought` }), false);
    assert.equal(isKept({ title: offTopicTitle, abstract: `${words(90)} drought vaccine` }), false);
  });

  it("applies to every source and ignores the subject category", () => {
    for (const primarySource of ["biorxiv", "medrxiv", "pubmed", "arxiv"] as const) {
      assert.equal(isKept({ primarySource, title: offTopicTitle, sourceCategory: "genomics" }), false);
      assert.equal(isKept({ primarySource, title: "Drought response", sourceCategory: "neuroscience" }), true);
    }
  });
});

describe("keyword matching", () => {
  it("matches word starts, with hyphens equal to spaces", () => {
    assert.equal(matchTopic("Single-cell RNA atlas").topic, "genomics");
    assert.equal(matchTopic("Vaccination campaign").topic, "vaccines");
    assert.equal(matchTopic("Arid soils").topic, "desert_agbio");
    assert.equal(matchTopic("Binding to polysaccharide, acarid mites, aridity").topic, null);
  });

  it("ignores common words that appear across unrelated fields", () => {
    for (const text of [
      "Adjuvant chemotherapy for colon cancer",
      "Protein expression was measured by Western blot",
      "Whole wheat bread and the food desert",
      "The bacterial genome",
    ]) {
      assert.equal(matchTopic(text).topic, null, text);
    }
  });
});

describe("per-source cap", () => {
  it("applies to each source separately and counts what was cut", () => {
    const papers = (["biorxiv", "pubmed"] as const).flatMap((primarySource) =>
      Array.from({ length: 5 }, (_, index) => makePaper({ primarySource, sourceId: `id-${index}` })),
    );
    const { kept, rejected } = filterRadarCandidates(papers, { maxPerSource: { biorxiv: 3, pubmed: 1 } });
    assert.equal(kept.filter((paper) => paper.primarySource === "biorxiv").length, 3);
    assert.equal(kept.filter((paper) => paper.primarySource === "pubmed").length, 1);
    assert.equal(rejected.overCap, 6);
  });

  it("never passes more than 100 papers in total by default", () => {
    const papers = (["biorxiv", "medrxiv", "pubmed", "arxiv"] as const).flatMap((primarySource) =>
      Array.from({ length: 200 }, (_, index) => makePaper({ primarySource, sourceId: `id-${index}` })),
    );
    assert.equal(filterRadarCandidates(papers).kept.length, 100);
  });

  it("does not let a large topic crowd out a small one", () => {
    const genomics = Array.from({ length: 20 }, (_, index) =>
      makePaper({ sourceId: `g-${index}`, title: "Single-cell RNA and exome sequencing with CRISPR" }),
    );
    const desert = makePaper({ sourceId: "d-0", title: "Drought response" });
    const { kept } = filterRadarCandidates([...genomics, desert], { maxPerSource: { biorxiv: 4 } });
    assert.equal(kept.length, 4);
    assert.ok(kept.some((paper) => paper.sourceId === "d-0"));
  });

  it("selects the same papers whatever order they arrive in", () => {
    const papers = Array.from({ length: 10 }, (_, index) => makePaper({ sourceId: `id-${index}` }));
    const select = (input: RawPaper[]) =>
      filterRadarCandidates(input, { maxPerSource: { biorxiv: 4 } }).kept.map((paper) => paper.sourceId);
    assert.deepEqual(select(papers), select([...papers].reverse()));
  });
});
