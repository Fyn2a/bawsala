import { z } from "zod";

import type { Pillar } from "../../src/lib/types";
import { fetchWithRetry, sleep } from "../lib/http";
import { extractCodeUrls, normalizeDoi } from "../lib/normalize";
import { parseValid, rawPaperSchema, type FetcherDeps, type RawPaper } from "../lib/types";
import { attribute, child, children, createXmlParser, markupTextOf, textOf } from "../lib/xml";

const EUTILS_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const DEFAULT_DAYS = 2;
const DEFAULT_MAX_PER_PILLAR = 25;
const EFETCH_CHUNK_SIZE = 50;
const KEYLESS_DELAY_MS = 400;
const KEYED_DELAY_MS = 150;

export const PILLAR_QUERIES: Record<Pillar, string> = {
  genomics: `"Genomics"[mh] OR "Genome-Wide Association Study"[mh] OR "Gene Editing"[mh] OR "Genetic Therapy"[mh] OR "Single-Cell Analysis"[mh] OR "Pharmacogenetics"[mh] OR "whole genome sequencing"[tiab] OR "exome sequencing"[tiab] OR "single-cell RNA"[tiab] OR "spatial transcriptomics"[tiab] OR CRISPR[tiab] OR "polygenic risk"[tiab] OR "variant effect"[tiab] OR consanguineous[tiab]`,
  biomanufacturing: `"Bioreactors"[mh] OR "Metabolic Engineering"[mh] OR "Biosimilar Pharmaceuticals"[mh] OR "Protein Engineering"[mh] OR "CHO Cells"[mh] OR biomanufacturing[tiab] OR bioprocess*[tiab] OR "Chinese hamster ovary"[tiab] OR "cell-free protein synthesis"[tiab] OR biosimilar*[tiab] OR "enzyme engineering"[tiab] OR "directed evolution"[tiab] OR "metabolic engineering"[tiab]`,
  vaccines: `"Vaccines"[mh] OR "Adjuvants, Immunologic"[mh] OR "mRNA vaccine"[tiab] OR "lipid nanoparticle"[tiab] OR "vaccine candidate"[tiab] OR "vaccine platform"[tiab] OR immunogen[tiab] OR "thermostable vaccine"[tiab] OR "MERS-CoV"[tiab]`,
  desert_agbio: `"Droughts"[mh] OR "Salt Tolerance"[mh] OR "Thermotolerance"[mh] OR "Salt-Tolerant Plants"[mh] OR "drought tolerance"[tiab] OR "salt tolerance"[tiab] OR "salinity stress"[tiab] OR "heat tolerance"[tiab] OR halophyte*[tiab] OR "date palm"[tiab] OR "Phoenix dactylifera"[tiab] OR "arid soil"[tiab] OR "rhizosphere microbiome"[tiab] OR microalgae[tiab]`,
};

// PubMed's operator is NOT. It silently ignores the NOT in "AND NOT", which would invert this
// filter and return only letters and case reports. Conference supplements arrive by the hundred,
// labelled as journal articles, and would use up the small number of results per pillar.
const NOISE_EXCLUSION = `NOT (Letter[pt] OR Editorial[pt] OR Comment[pt] OR "Case Reports"[pt] OR "Retracted Publication"[pt] OR "Abstract Supplement"[ti])`;

const esearchSchema = z.object({
  esearchresult: z.object({
    ERROR: z.string().optional(),
    idlist: z.array(z.string()).default([]),
  }),
});

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// Titles and abstracts contain inline markup. Stop nodes keep it as raw text in document order.
const parser = createXmlParser({ stopNodes: ["..ArticleTitle", "..AbstractText"] });

function parseDate(node: unknown): { date: string; isComplete: boolean } | null {
  const year = /\d{4}/.exec(textOf(child(node, "Year")) || textOf(child(node, "MedlineDate")))?.[0];
  if (!year) {
    return null;
  }
  const rawMonth = textOf(child(node, "Month")).toLowerCase();
  const month = Number(rawMonth) || MONTHS.indexOf(rawMonth.slice(0, 3)) + 1;
  const day = Number(textOf(child(node, "Day")));
  return {
    date: [year, String(month || 1).padStart(2, "0"), String(day || 1).padStart(2, "0")].join("-"),
    isComplete: month > 0 && day > 0,
  };
}

/**
 * The electronic date when there is one. Print dates are often missing the day or lie in the
 * future, so PubMed's own entry date is preferred over those.
 */
function publicationDate(article: unknown, pubmedData: unknown): string {
  const electronic = parseDate(child(article, "ArticleDate"));
  if (electronic) {
    return electronic.date;
  }
  const print = parseDate(child(article, "Journal", "JournalIssue", "PubDate"));
  const entryNode = children(child(pubmedData, "History"), "PubMedPubDate").find((node) =>
    ["pubmed", "entrez"].includes(attribute(node, "PubStatus") ?? ""),
  );
  const entry = parseDate(entryNode);
  if (print?.isComplete && (!entry || print.date <= entry.date)) {
    return print.date;
  }
  return entry?.date ?? print?.date ?? "";
}

function parseAbstract(article: unknown): string | null {
  const sections = children(child(article, "Abstract"), "AbstractText").map((node) => {
    const text = markupTextOf(node);
    const label = attribute(node, "Label");
    return label && text ? `${label}: ${text}` : text;
  });
  return sections.filter(Boolean).join(" ") || null;
}

function parseAuthors(article: unknown): RawPaper["authors"] {
  return children(child(article, "AuthorList"), "Author")
    .map((author) => {
      const personalName = [textOf(child(author, "ForeName")), textOf(child(author, "LastName"))]
        .filter(Boolean)
        .join(" ");
      const affiliation = textOf(child(author, "AffiliationInfo", "Affiliation"));
      return {
        name: personalName || textOf(child(author, "CollectiveName")),
        ...(affiliation && { affiliation }),
      };
    })
    .filter(({ name }) => name.length > 0);
}

function toRawPaper(record: unknown): RawPaper {
  const citation = child(record, "MedlineCitation");
  const article = child(citation, "Article");
  const pubmedData = child(record, "PubmedData");

  const pmid = textOf(child(citation, "PMID"));
  // Only this ArticleIdList is the paper's own; the ones under ReferenceList are cited works.
  const doiNode =
    children(child(pubmedData, "ArticleIdList"), "ArticleId").find(
      (node) => attribute(node, "IdType") === "doi",
    ) ?? children(article, "ELocationID").find((node) => attribute(node, "EIdType") === "doi");
  const abstract = parseAbstract(article);
  const publicationTypes = children(child(article, "PublicationTypeList"), "PublicationType").map(textOf);

  return {
    primarySource: "pubmed",
    sourceId: pmid,
    doi: normalizeDoi(textOf(doiNode)),
    title: markupTextOf(child(article, "ArticleTitle")),
    abstract,
    authors: parseAuthors(article),
    journalOrServer: textOf(child(article, "Journal", "Title")) || "PubMed",
    publishedAt: publicationDate(article, pubmedData),
    // PubMed also indexes NIH-funded preprints, which are not peer reviewed.
    publicationStatus: publicationTypes.includes("Preprint") ? "preprint" : "peer_reviewed",
    publishedDoi: null,
    sourceUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    codeUrls: extractCodeUrls(abstract),
    publicationTypes,
  };
}

/** Parses an efetch PubmedArticleSet document. */
export function parsePubmedXml(xml: string): RawPaper[] {
  const root = child(parser.parse(xml), "PubmedArticleSet");
  if (root === undefined) {
    throw new Error("PubMed efetch returned an unexpected document");
  }
  return parseValid(rawPaperSchema, children(root, "PubmedArticle").map(toRawPaper), "pubmed");
}

/** Recent research articles matching at least one pillar query. */
export async function fetchPubmed(
  options: { days?: number; maxPerPillar?: number } & FetcherDeps = {},
): Promise<RawPaper[]> {
  const {
    days = DEFAULT_DAYS,
    maxPerPillar = DEFAULT_MAX_PER_PILLAR,
    fetchImpl,
    sleepImpl = sleep,
  } = options;
  const apiKey = process.env.NCBI_API_KEY;
  const email = process.env.NCBI_EMAIL;
  const delayMs = apiKey ? KEYED_DELAY_MS : KEYLESS_DELAY_MS;

  let isFirstRequest = true;
  async function request(endpoint: string, params: Record<string, string>): Promise<Response> {
    if (!isFirstRequest) {
      await sleepImpl(delayMs);
    }
    isFirstRequest = false;
    const query = new URLSearchParams({
      db: "pubmed",
      tool: "bawsala-bio",
      ...(email && { email }),
      ...(apiKey && { api_key: apiKey }),
      ...params,
    });
    return fetchWithRetry(`${EUTILS_URL}/${endpoint}?${query}`, { fetchImpl, sleepImpl });
  }

  const pmids = new Set<string>();
  for (const [pillar, query] of Object.entries(PILLAR_QUERIES)) {
    const response = await request("esearch.fcgi", {
      term: `(${query}) ${NOISE_EXCLUSION}`,
      // Entry date, not publication date: print dates can be months away from indexing.
      datetype: "edat",
      reldate: String(days),
      retmax: String(maxPerPillar),
      retmode: "json",
    });
    const { esearchresult } = esearchSchema.parse(await response.json());
    if (esearchresult.ERROR) {
      throw new Error(`PubMed esearch failed for ${pillar}: ${esearchresult.ERROR}`);
    }
    esearchresult.idlist.forEach((pmid) => pmids.add(pmid));
  }

  const ids = [...pmids];
  const papers: RawPaper[] = [];
  for (let start = 0; start < ids.length; start += EFETCH_CHUNK_SIZE) {
    const chunk = ids.slice(start, start + EFETCH_CHUNK_SIZE);
    const response = await request("efetch.fcgi", { id: chunk.join(","), retmode: "xml" });
    papers.push(...parsePubmedXml(await response.text()));
  }
  return papers;
}
