import assert from "node:assert/strict";
import { it } from "node:test";

import { createFakeNetwork, readFixture } from "../lib/test-helpers";
import { fetchBiorxivFamily } from "./biorxiv";

const now = new Date("2026-12-19T09:00:00Z");

function makeItem(index: number, overrides: Record<string, unknown> = {}) {
  return {
    doi: `10.1101/2026.12.18.${index}`,
    title: `Title ${index}`,
    authors: "Doe, J. A.; Genome Consortium",
    date: "2026-12-18",
    version: "1",
    type: "new results",
    category: "genomics",
    abstract: "Abstract. Code: https://github.com/lab/tool.",
    published: "NA",
    ...overrides,
  };
}

const page = (collection: unknown[], total = collection.length) =>
  JSON.stringify({ messages: [{ status: "ok", total: String(total) }], collection });

it("maps a recorded bioRxiv page", async () => {
  const network = createFakeNetwork(() => readFixture("biorxiv-details.json"));
  const papers = await fetchBiorxivFamily("biorxiv", { ...network, now });

  assert.equal(network.requests[0].href, "https://api.biorxiv.org/details/biorxiv/2026-12-17/2026-12-19/0/json");
  assert.equal(papers.length, 3);
  const [paper] = papers;
  assert.equal(paper.primarySource, "biorxiv");
  assert.equal(paper.sourceId, "10.64898/2026.02.17.706430");
  assert.equal(paper.doi, paper.sourceId);
  assert.equal(paper.sourceUrl, "https://www.biorxiv.org/content/10.64898/2026.02.17.706430v4");
  assert.equal(paper.publishedAt, "2026-12-17");
  assert.equal(paper.publicationStatus, "preprint");
  assert.equal(paper.publishedDoi, null);
  assert.equal(paper.sourceCategory, "neuroscience");
  assert.deepEqual(paper.authors[0], { name: "H. S. Wirtshafter" });
});

it("maps a recorded medRxiv page from its own host", async () => {
  const network = createFakeNetwork(() => readFixture("medrxiv-details.json"));
  const papers = await fetchBiorxivFamily("medrxiv", { ...network, now });

  assert.equal(network.requests[0].href, "https://api.medrxiv.org/details/medrxiv/2026-12-17/2026-12-19/0/json");
  assert.deepEqual(papers[0].publicationTypes, ["WITHDRAWN"]);
  assert.equal(papers[1].journalOrServer, "medRxiv");
  assert.equal(papers[1].authors.length, 10, "authors are capped");
});

it("pages in steps of 30 with a pause, and stops at a short page", async () => {
  const items = Array.from({ length: 65 }, (_, index) => makeItem(index));
  const network = createFakeNetwork((url) => {
    const cursor = Number(url.pathname.split("/").at(-2));
    return page(items.slice(cursor, cursor + 30), items.length);
  });
  const papers = await fetchBiorxivFamily("biorxiv", { ...network, now, days: 5 });

  assert.equal(papers.length, 65);
  assert.ok(network.requests[0].pathname.includes("/2026-12-14/2026-12-19/"));
  assert.deepEqual(network.events, ["request", "sleep 750", "request", "sleep 750", "request"]);
});

it("stops at maxPages and reports what is missing", async () => {
  const reports: string[] = [];
  const network = createFakeNetwork((_url, index) =>
    page(Array.from({ length: 30 }, (_, item) => makeItem(index * 30 + item)), 900),
  );
  await fetchBiorxivFamily("biorxiv", {
    ...network,
    now,
    maxPages: 2,
    onIncomplete: (message) => reports.push(message),
  });
  assert.equal(network.requests.length, 2);
  assert.deepEqual(reports, ["Stopped at maxPages=2: read 60 of 900 records"]);
});

it("keeps only the latest version of a preprint, comparing numerically", async () => {
  const network = createFakeNetwork(() =>
    page([
      makeItem(1, { version: "9" }),
      makeItem(1, { version: "10", title: "Newest", published: "10.1038/ABC" }),
      makeItem(1, { version: "2" }),
    ]),
  );
  const papers = await fetchBiorxivFamily("biorxiv", { ...network, now });
  assert.equal(papers.length, 1);
  assert.equal(papers[0].title, "Newest");
  assert.equal(papers[0].publishedDoi, "10.1038/abc");
  assert.deepEqual(papers[0].codeUrls, ["https://github.com/lab/tool"]);
  assert.deepEqual(papers[0].authors, [{ name: "J. A. Doe" }, { name: "Genome Consortium" }]);
});

it("returns nothing for an empty window and skips a malformed record", async () => {
  const empty = createFakeNetwork(() => JSON.stringify({ messages: [{ status: "no posts found" }], collection: [] }));
  assert.deepEqual(await fetchBiorxivFamily("biorxiv", { ...empty, now }), []);

  const mixed = createFakeNetwork(() => page([makeItem(1), makeItem(2, { title: null })]));
  assert.equal((await fetchBiorxivFamily("biorxiv", { ...mixed, now })).length, 1);
});

it("fails when every record is malformed, because the API format has changed", async () => {
  const network = createFakeNetwork(() => page([{ unexpected: true }]));
  await assert.rejects(fetchBiorxivFamily("biorxiv", { ...network, now }), /failed validation/);
});
