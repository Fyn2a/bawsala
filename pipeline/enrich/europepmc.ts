import { z } from "zod";

import { fetchWithRetry } from "../lib/http";
import { extractCodeUrls, normalizeDoi } from "../lib/normalize";
import type { FetcherDeps } from "../lib/types";
import { attribute, children, createXmlParser } from "../lib/xml";

const API_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest";
/** Full-text documents are large and the service has been seen taking 40 seconds to start replying. */
const FULL_TEXT_TIMEOUT_MS = 60_000;

const searchSchema = z.object({
  resultList: z.object({
    result: z.array(
      z.looseObject({
        pmcid: z.string().optional(),
        isOpenAccess: z.string().optional(),
        abstractText: z.string().optional(),
      }),
    ),
  }),
});

const AVAILABILITY_TITLE =
  /\b(?:data|code|software|materials?|resources?)\b.*\bavailab|\bavailab.*\b(?:data|code|software|materials?|resources?)\b/i;
const AVAILABILITY_TYPE = /availab/i;

// Ordered output keeps each text run separate. The default mode joins the runs around a child
// element ("see URL<sup>1</sup>and"), which would corrupt titles and links.
const parser = createXmlParser({ preserveOrder: true });

/** Every text and attribute value below a node. Cited works are skipped: their code is not ours. */
function collectStrings(node: unknown): string[] {
  if (typeof node === "string") {
    return [node];
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  return Object.entries(node).flatMap(([name, value]) =>
    name === "ref-list" ? [] : collectStrings(value),
  );
}

/** In ordered output an element is `{ [tag]: children[], ":@": attributes }`. */
function isAvailabilitySection(element: object): boolean {
  const { ":@": attributes, ...content } = element as Record<string, unknown>;
  const type = attribute(attributes, "sec-type") ?? attribute(attributes, "notes-type") ?? "";
  const titles = Object.values(content)
    .flat()
    .flatMap((childNode) => children(childNode, "title"));
  const titleText = collectStrings(titles).join(" ").replace(/\s+/g, " ");
  return AVAILABILITY_TYPE.test(type) || AVAILABILITY_TITLE.test(titleText);
}

function findAvailabilitySections(node: unknown): unknown[] {
  if (Array.isArray(node)) {
    return node.flatMap(findAvailabilitySections);
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  return isAvailabilitySection(node)
    ? [node]
    : Object.values(node).flatMap(findAvailabilitySections);
}

/**
 * Code links from a JATS article: its data and code availability sections when they contain any,
 * otherwise the rest of the document without the reference list.
 */
export function extractCodeUrlsFromJats(xml: string): string[] {
  const document: unknown = parser.parse(xml);
  const sectionText = collectStrings(findAvailabilitySections(document)).join("\n");
  const fromSections = extractCodeUrls(sectionText);
  return fromSections.length > 0
    ? fromSections
    : extractCodeUrls(collectStrings(document).join("\n"));
}

/**
 * Looks for a paper's code links in Europe PMC, first in the search record and then in the
 * open-access full text. Never throws: enrichment is optional, so failures log and return [].
 */
export async function findCodeUrlsViaEuropePmc(
  doi: string,
  deps: Omit<FetcherDeps, "now"> = {},
): Promise<string[]> {
  const normalizedDoi = normalizeDoi(doi);
  if (!normalizedDoi || normalizedDoi.includes('"')) {
    return [];
  }
  try {
    const params = new URLSearchParams({
      query: `DOI:"${normalizedDoi}"`,
      format: "json",
      resultType: "core",
      pageSize: "1",
    });
    const response = await fetchWithRetry(`${API_URL}/search?${params}`, deps);
    const record = searchSchema.parse(await response.json()).resultList.result[0];
    if (!record) {
      return [];
    }

    // The whole record is scanned because the fields holding availability data vary by article.
    const fromRecord = extractCodeUrls(collectStrings(record).join("\n"));
    if (fromRecord.length > 0 || !record.pmcid || record.isOpenAccess !== "Y") {
      return fromRecord;
    }

    const fullText = await fetchWithRetry(`${API_URL}/${record.pmcid}/fullTextXML`, {
      ...deps,
      timeoutMs: FULL_TEXT_TIMEOUT_MS,
      maxAttempts: 2,
    });
    return extractCodeUrlsFromJats(await fullText.text());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[europepmc] No code links for ${normalizedDoi}: ${message}`);
    return [];
  }
}
