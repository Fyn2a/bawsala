import type { Pillar } from "../src/lib/types";

export type Topic = Pillar | "bio_ai";

/**
 * Stage 1 vocabulary, from the pillar definitions in docs/ai-rubric-specs.md (section 4).
 * Terms match case-insensitively at the start of a word, so "vaccin" covers "vaccine" and
 * "vaccination". A trailing "$" makes the word end there. A space also matches a hyphen.
 *
 * Prefer phrases to single words. "adjuvant" also finds chemotherapy, "protein expression" any
 * Western blot, "genom" most of biology, and "wheat" nutrition studies.
 */
export const STAGE1_KEYWORDS: Record<Topic, readonly string[]> = {
  genomics: [
    "whole genome",
    "population genom",
    "clinical genom",
    "functional genom",
    "comparative genom",
    "genomic medicine",
    "genome assembly",
    "genome wide",
    "pangenom",
    "exome",
    "gwas$",
    "consanguin",
    "mendelian",
    "rare disease",
    "autosomal recessive",
    "recessive disorder",
    "recessive variant",
    "carrier screening",
    "newborn screening",
    "founder variant",
    "founder mutation",
    "pharmacogen",
    "polygenic",
    "pathogenic variant",
    "variant effect",
    "single cell rna",
    "single cell seq",
    "single cell transcriptom",
    "single cell atac",
    "single cell multiom",
    "single nucleus",
    "scrna",
    "spatial transcriptom",
    "spatial omics",
    "multiomic",
    "multi omic",
    "crispr",
    "gene edit",
    "base edit",
    "prime edit",
    "gene therap",
    "long read",
    "nanopore",
  ],
  biomanufacturing: [
    "biomanufactur",
    "bioprocess",
    "bioreactor",
    "fed batch",
    "cho cell",
    "chinese hamster ovary",
    "cell free protein",
    "cell free synthesis",
    "cell free expression",
    "cell free system",
    "cell line engineering",
    "biosimilar",
    "recombinant protein",
    "heterologous expression",
    "protein titer",
    "protein yield",
    "antibody engineering",
    "antibody discovery",
    "antibody design",
    "antibody production",
    "therapeutic antibod",
    "bispecific antibod",
    "nanobod",
    "metabolic engineering",
    "synthetic biology",
    "enzyme engineering",
    "protein engineering",
    "directed evolution",
    "biocataly",
    "industrial fermentation",
    "microbial fermentation",
    "precision fermentation",
    "downstream processing",
    "pichia",
    "komagataella",
  ],
  vaccines: [
    "vaccin",
    "mrna lnp",
    "lipid nanoparticle",
    "vaccine adjuvant",
    "adjuvant formulation",
    "adjuvanted",
    "immunogen",
    "antigen design",
    "viral vector",
    "neutralizing antibod",
    "neutralising antibod",
    "thermostab",
    "cold chain",
    "mers cov",
    "pandemic preparedness",
    "phage therap",
    "antimicrobial peptide",
  ],
  desert_agbio: [
    "drought",
    "salinity",
    "salt stress",
    "salt toleran",
    "heat toleran",
    "thermotoleran",
    "abiotic stress",
    "halophyt",
    "arid$",
    "semi arid",
    "desert plant",
    "desert soil",
    "desert microbiom",
    "date palm",
    "phoenix dactylifera",
    "rhizosphere",
    "soil microbiom",
    "microalga",
    "saline water",
    "controlled environment agriculture",
    "crop improvement",
  ],
  bio_ai: [
    "protein language model",
    "genomic language model",
    "dna language model",
    "biological foundation model",
    "genomic foundation model",
    "cell foundation model",
    "protein design",
    "protein structure prediction",
    "alphafold",
    "esm 2",
    "esm2",
    "esmfold",
    "rosettafold",
    "rfdiffusion",
    "proteinmpnn",
    "drug discovery",
    "virtual screening",
    "molecular generation",
    "binding affinity prediction",
    "virtual cell",
    "perturbation prediction",
    "deep mutational scanning",
  ],
};

function toPattern(term: string): RegExp {
  const body = term.replace(/\$$/, "").replaceAll(" ", "[\\s-]+");
  const wordEnd = term.endsWith("$") ? "(?![\\p{L}\\p{N}])" : "";
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${wordEnd}`, "iu");
}

const PATTERNS = Object.entries(STAGE1_KEYWORDS).map(([topic, terms]) => ({
  topic: topic as Topic,
  patterns: terms.map(toPattern),
}));

export type TopicMatch = {
  /** The topic with the most matching terms, or null when none match. */
  topic: Topic | null;
  /** How many distinct terms of that topic appear. */
  score: number;
};

export function matchTopic(text: string): TopicMatch {
  let best: TopicMatch = { topic: null, score: 0 };
  for (const { topic, patterns } of PATTERNS) {
    const score = patterns.filter((pattern) => pattern.test(text)).length;
    if (score > best.score) {
      best = { topic, score };
    }
  }
  return best;
}
