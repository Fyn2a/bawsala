import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

import { drizzle } from "drizzle-orm/pg-proxy";

import * as schema from "../../src/db/schema";
import { createFakeNetwork, readFixture } from "../lib/test-helpers";
import { fetchOpenAlexKsaWorks, syncInstitutionOpenAlexIds } from "./openalex";

const now = new Date("2026-12-19T09:00:00Z");

beforeEach(() => {
  delete process.env.OPENALEX_API_KEY;
});
afterEach(() => {
  delete process.env.OPENALEX_API_KEY;
});

function makeWork(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `https://openalex.org/${id}`,
    doi: null,
    title: "A title",
    type: "article",
    publication_date: "2026-12-10",
    is_retracted: false,
    abstract_inverted_index: null,
    primary_location: null,
    authorships: [],
    ...overrides,
  };
}

const page = (results: unknown[], nextCursor: string | null = null, count = results.length) =>
  JSON.stringify({ meta: { count, next_cursor: nextCursor }, results });

it("maps recorded works", async () => {
  const network = createFakeNetwork(() => readFixture("openalex-works.json"));
  const [multiSite, withoutAbstract, preprint] = await fetchOpenAlexKsaWorks({ ...network, now });

  assert.equal(multiSite.sourceId, "W7127377813");
  assert.equal(multiSite.doi, "10.1186/s13073-026-01845-1");
  assert.equal(multiSite.journalOrServer, "Genome Medicine");
  assert.equal(multiSite.publicationStatus, "peer_reviewed");
  assert.match(multiSite.abstract ?? "", /^Background Klebsiella pneumoniae is a major causative agent of/);
  assert.equal(multiSite.ksaInstitutionSlugs?.length, 2, "links every Saudi institution");
  assert.equal(multiSite.authors.length, 10, "authors are capped");
  assert.equal(withoutAbstract.abstract, null);
  assert.equal(preprint.publicationStatus, "preprint");
});

it("sends one filter covering all institutions, domains and the default 14 days", async () => {
  process.env.OPENALEX_API_KEY = "key";
  const network = createFakeNetwork(() => page([]));
  assert.deepEqual(await fetchOpenAlexKsaWorks({ ...network, now }), []);

  const params = network.requests[0].searchParams;
  assert.equal(
    params.get("filter"),
    "institutions.ror:01q3tbs38|05n0wgt02|02f81g417|009p8zv69,type:article|preprint,primary_topic.domain.id:1|4,from_publication_date:2026-12-05",
  );
  assert.equal(params.get("per-page"), "100");
  assert.equal(params.get("cursor"), "*");
  assert.equal(params.get("api_key"), "key");
});

it("follows cursors until they run out", async () => {
  const network = createFakeNetwork((url) =>
    url.searchParams.get("cursor") === "*" ? page([makeWork("W1")], "next", 2) : page([makeWork("W2")], null, 2),
  );
  const papers = await fetchOpenAlexKsaWorks({ ...network, now });
  assert.deepEqual(papers.map((paper) => paper.sourceId), ["W1", "W2"]);
  assert.deepEqual(network.requests.map((url) => url.searchParams.get("cursor")), ["*", "next"]);
});

it("stops at maxWorks", async () => {
  const network = createFakeNetwork(() => page([makeWork("W1"), makeWork("W2")], "more", 50));
  const papers = await fetchOpenAlexKsaWorks({ ...network, now, maxWorks: 1 });
  assert.equal(papers.length, 1);
  assert.equal(network.requests.length, 1);
});

it("matches institutions by ROR or OpenAlex ID, finding late authors, and skips retractions", async () => {
  const otherAuthor = { author: { display_name: "X Y" }, institutions: [] };
  const work = makeWork("W1", {
    authorships: [
      ...Array.from({ length: 12 }, () => otherAuthor),
      { author: { display_name: "K" }, institutions: [{ id: "https://openalex.org/I9", ror: "https://ror.org/01q3tbs38" }] },
      { author: { display_name: "S" }, institutions: [{ id: "https://openalex.org/I7", ror: null }] },
    ],
  });
  const network = createFakeNetwork(() => page([work, makeWork("W2", { is_retracted: true })]));
  const papers = await fetchOpenAlexKsaWorks({ ...network, now, institutionIds: new Map([["I7", "ksu"]]) });

  assert.equal(papers.length, 1);
  assert.deepEqual(papers[0].ksaInstitutionSlugs, ["kaust", "ksu"]);
  assert.equal(papers[0].journalOrServer, "Unknown source");
  assert.equal(papers[0].sourceUrl, "https://openalex.org/W1");
});

type InstitutionRow = [string, string, string, string, string, string | null];

/** A Drizzle client over an in-memory ksa_institutions table; no SQL server involved. */
function createInstitutionDb(rows: InstitutionRow[]) {
  return drizzle(
    async (sql, params) => {
      if (sql.startsWith("update")) {
        const [openalexId, id] = params as [string, string];
        const row = rows.find((candidate) => candidate[0] === id);
        assert.ok(row);
        row[5] = openalexId;
        return { rows: [] };
      }
      return { rows: sql.includes("is null") ? rows.filter((row) => row[5] === null) : rows };
    },
    { schema },
  );
}

it("looks up and stores only the missing institution IDs", async () => {
  const rows: InstitutionRow[] = [
    ["id-1", "kaust", "KAUST", "KAUST", "https://ror.org/01q3tbs38", null],
    ["id-2", "ksu", "KSU", "KSU", "https://ror.org/02f81g417", "I28022161"],
  ];
  const network = createFakeNetwork(() => readFixture("openalex-institution.json"));
  const ids = await syncInstitutionOpenAlexIds(createInstitutionDb(rows), network);

  assert.deepEqual(network.requests.map((url) => url.pathname), ["/institutions/ror:01q3tbs38"]);
  assert.equal(rows[0][5], "I71920554");
  assert.deepEqual([...ids], [["I71920554", "kaust"], ["I28022161", "ksu"]]);
});

it("stores the other IDs when one lookup fails, then reports the failure", async () => {
  const rows: InstitutionRow[] = [
    ["id-1", "ksu", "KSU", "KSU", "https://ror.org/02f81g417", null],
    ["id-2", "kaust", "KAUST", "KAUST", "https://ror.org/01q3tbs38", null],
  ];
  const network = createFakeNetwork((url) =>
    url.pathname.includes("02f81g417") ? { status: 404 } : readFixture("openalex-institution.json"),
  );
  await assert.rejects(syncInstitutionOpenAlexIds(createInstitutionDb(rows), network), /ksu: HTTP 404/);
  assert.equal(rows[1][5], "I71920554");
});
