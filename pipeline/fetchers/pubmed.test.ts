import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import { createFakeNetwork, readFixture } from "../lib/test-helpers";
import { fetchPubmed, parsePubmedXml } from "./pubmed";

beforeEach(() => {
  delete process.env.NCBI_API_KEY;
  delete process.env.NCBI_EMAIL;
});
afterEach(() => {
  delete process.env.NCBI_API_KEY;
  delete process.env.NCBI_EMAIL;
});

const search = (ids: string[]) => JSON.stringify({ esearchresult: { idlist: ids } });

function articleXml(article: string, pubmedData = ""): string {
  return `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">42</PMID><Article>${article}</Article></MedlineCitation><PubmedData>${pubmedData}</PubmedData></PubmedArticle></PubmedArticleSet>`;
}

it("maps recorded efetch XML", () => {
  const papers = parsePubmedXml(readFixture("pubmed-efetch.xml"));
  assert.deepEqual(
    papers.map(({ sourceId, doi, publishedAt }) => ({ sourceId, doi, publishedAt })),
    [
      // "Dec 2026" has no day, so PubMed's entry date is used.
      { sourceId: "43213140", doi: "10.1002/alz71969_005843", publishedAt: "2026-12-19" },
      { sourceId: "43212730", doi: "10.1093/jac/dkag447", publishedAt: "2026-12-03" },
      { sourceId: "43212710", doi: "10.1111/mec.70708", publishedAt: papers[2].publishedAt },
    ],
  );
  assert.equal(papers[0].publicationStatus, "peer_reviewed");
  assert.equal(papers[0].journalOrServer, "Alzheimer's & dementia : the journal of the Alzheimer's Association");
  assert.match(papers[0].abstract ?? "", /^BACKGROUND: Apolipoprotein E ε4 .* METHODS: HT-4253.* CONCLUSION: /);
  assert.deepEqual(papers[0].authors[0], {
    name: "Jeremiah Bearss",
    affiliation: "Halia Therapeutics, Lehi, UT, USA.",
  });
  assert.equal(papers[2].authors[0].name, "Carlos Caballero-Díaz");
});

it("keeps inline markup text in order and finds code links", () => {
  const [paper] = parsePubmedXml(
    articleXml(
      `<ArticleTitle>Growth of <i>E. coli</i> at p&lt;0.05</ArticleTitle>
       <Journal><Title>J</Title></Journal>
       <ArticleDate><Year>2026</Year><Month>12</Month><Day>1</Day></ArticleDate>
       <Abstract><AbstractText>CO<sub>2</sub> rose. Code: https://github.com/lab/tool.</AbstractText></Abstract>`,
    ),
  );
  assert.equal(paper.title, "Growth of E. coli at p<0.05");
  assert.equal(paper.abstract, "CO2 rose. Code: https://github.com/lab/tool.");
  assert.deepEqual(paper.codeUrls, ["https://github.com/lab/tool"]);
  assert.equal(paper.publishedAt, "2026-12-01");
  assert.equal(paper.doi, null);
});

it("never takes a DOI from the reference list", () => {
  const [paper] = parsePubmedXml(
    articleXml(
      `<ArticleTitle>T</ArticleTitle><Journal><JournalIssue><PubDate><MedlineDate>2026 Nov-Dec</MedlineDate></PubDate></JournalIssue></Journal>`,
      `<ArticleIdList><ArticleId IdType="pubmed">42</ArticleId></ArticleIdList>
       <ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.1000/cited</ArticleId></ArticleIdList></Reference></ReferenceList>`,
    ),
  );
  assert.equal(paper.doi, null);
  assert.equal(paper.abstract, null);
  assert.equal(paper.publishedAt, "2026-01-01");
});

it("does not call an indexed preprint peer reviewed", () => {
  const [paper] = parsePubmedXml(
    articleXml(
      `<ArticleTitle>T</ArticleTitle><ArticleDate><Year>2026</Year><Month>12</Month><Day>01</Day></ArticleDate>
       <PublicationTypeList><PublicationType>Preprint</PublicationType></PublicationTypeList>`,
    ),
  );
  assert.equal(paper.publicationStatus, "preprint");
});

it("runs one search per pillar, deduplicates PMIDs and paces requests", async () => {
  const network = createFakeNetwork((url, index) =>
    url.pathname.endsWith("esearch.fcgi") ? search(["1", `${index + 2}`]) : readFixture("pubmed-efetch.xml"),
  );
  const papers = await fetchPubmed({ ...network, days: 3 });

  assert.equal(papers.length, 3);
  assert.equal(network.requests.length, 5);
  assert.equal(network.requests[4].searchParams.get("id"), "1,2,3,4,5");
  assert.deepEqual(network.sleeps, [400, 400, 400, 400]);
  const params = network.requests[0].searchParams;
  assert.equal(params.get("reldate"), "3");
  assert.equal(params.get("retmax"), "25");
  assert.equal(params.get("tool"), "bawsala-bio");
  assert.equal(params.has("api_key"), false);
  assert.equal(params.has("email"), false);
});

it("excludes noise with NOT, because PubMed ignores the NOT in 'AND NOT'", async () => {
  const network = createFakeNetwork(() => search([]));
  assert.deepEqual(await fetchPubmed(network), []);
  assert.equal(network.requests.length, 4, "no efetch without results");
  for (const request of network.requests) {
    const term = request.searchParams.get("term") ?? "";
    assert.match(term, /^\(.+\) NOT \(Letter\[pt\] OR Editorial\[pt\]/);
    assert.match(term, /OR "Abstract Supplement"\[ti\]\)$/);
    assert.doesNotMatch(term, /AND NOT/);
  }
});

it("uses the API key and email when configured, with faster pacing", async () => {
  process.env.NCBI_API_KEY = "key";
  process.env.NCBI_EMAIL = "team@example.org";
  const network = createFakeNetwork(() => search([]));
  await fetchPubmed(network);
  assert.equal(network.requests[0].searchParams.get("api_key"), "key");
  assert.equal(network.requests[0].searchParams.get("email"), "team@example.org");
  assert.deepEqual(network.sleeps, [150, 150, 150]);
});

it("splits efetch into chunks of 50", async () => {
  const network = createFakeNetwork((url, index) =>
    url.pathname.endsWith("esearch.fcgi")
      ? search(Array.from({ length: 20 }, (_, id) => `${index * 20 + id + 1}`))
      : "<PubmedArticleSet></PubmedArticleSet>",
  );
  await fetchPubmed(network).catch(() => undefined);
  const sizes = network.requests.slice(4).map((url) => url.searchParams.get("id")?.split(",").length);
  assert.deepEqual(sizes, [50, 30]);
});

it("reports search errors and unexpected documents", async () => {
  const network = createFakeNetwork(() => JSON.stringify({ esearchresult: { ERROR: "Invalid db" } }));
  await assert.rejects(fetchPubmed(network), /genomics: Invalid db/);
  assert.throws(() => parsePubmedXml("<html><body>Down</body></html>"), /unexpected document/);
});
