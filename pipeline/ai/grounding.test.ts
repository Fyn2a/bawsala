import assert from "node:assert/strict";
import { it } from "node:test";

import { dropUngroundedMethods } from "./grounding";
import { makeAnalysis } from "./test-helpers";

function ground(name: string, text: string) {
  const methods_and_tools = { experimental_methods: [name], ai_models_tools: [], stated_in_abstract: true };
  const { output, dropped } = dropUngroundedMethods(makeAnalysis({ methods_and_tools }), text);
  return { kept: output.methods_and_tools.experimental_methods, dropped };
}

it("keeps names that the text uses, allowing for endings, spacing and word order", () => {
  for (const [name, text] of [
    ["flow cytometry", "a label-free flow cytometric method"],
    ["scRNAseq", "We applied scRNA-seq to leaves"],
    ["whole-exome sequencing", "sequencing of whole exomes in 19 probands"],
    ["HPLC analysis", "yield was confirmed by HPLC."],
    ["Boltz-2", "scoring with Boltz-2 affinities"],
    ["KEGG/GO", "enrichment in KEGG and GO terms"],
    ["LNPs", "an LNP formulation"],
  ]) {
    assert.deepEqual(ground(name, text), { kept: [name], dropped: [] }, name);
  }
});

it("drops names that the text does not use", () => {
  for (const [name, text] of [
    ["dynamic light scattering", "Dyes did not change hydrodynamic diameter or polydispersity"],
    ["AlphaFold3", "structures from AlphaFold2 and AlphaFold"],
    ["proteomics", "recombinant proteins were purified"],
    ["spectrophotometry", "measured by fluorescence spectroscopy"],
    ["PCR", "RT-qPCR confirmed expression"],
    ["assay", "an assay was developed"],
    // Every word occurs, but in unrelated places.
    ["flow imaging", "gene flow was low. Later that year the team also collected many satellite imaging scenes"],
  ]) {
    assert.deepEqual(ground(name, text), { kept: [], dropped: [name] }, name);
  }
});

it("removes only the bracketed detail when the rest is supported", () => {
  assert.deepEqual(ground("RNA sequencing (Illumina NovaSeq)", "RNA sequencing of roots"), {
    kept: ["RNA sequencing"],
    dropped: ["RNA sequencing (Illumina NovaSeq)"],
  });
});

it("checks AI tools too", () => {
  const { output, dropped } = dropUngroundedMethods(makeAnalysis(), "We used scRNA-seq.");
  assert.deepEqual(output.methods_and_tools.ai_models_tools, []);
  assert.deepEqual(dropped, ["ESM-2"]);
});
