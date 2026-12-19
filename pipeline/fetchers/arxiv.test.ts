import assert from "node:assert/strict";
import { it } from "node:test";

import { createFakeNetwork, readFixture } from "../lib/test-helpers";
import { fetchArxiv, parseArxivFeed } from "./arxiv";

const now = new Date("2026-12-19T09:00:00Z");

function feed(...entries: Array<{ id: string; published?: string; extra?: string }>): string {
  const body = entries
    .map(
      ({ id, published = "2026-12-18T10:00:00Z", extra = "" }) =>
        `<entry><id>http://arxiv.org/abs/${id}</id><title>A title\n  over two lines</title><summary>Text</summary><published>${published}</published><author><name>A B</name></author>${extra}</entry>`,
    )
    .join("");
  return `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">${body}</feed>`;
}

it("maps a recorded feed", () => {
  const [paper, second] = parseArxivFeed(readFixture("arxiv-feed.xml"));
  assert.equal(paper.sourceId, "2612.29391");
  assert.equal(paper.doi, "10.48550/arxiv.2612.29391");
  assert.equal(paper.sourceUrl, "https://arxiv.org/abs/2612.29391");
  assert.equal(paper.publishedAt, "2026-12-17");
  assert.equal(paper.publicationStatus, "preprint");
  assert.equal(paper.sourceCategory, "cs.AI");
  assert.equal(paper.authors.length, 4);
  // These links appear only in the comment field.
  assert.deepEqual(paper.codeUrls, [
    "https://github.com/Reddy-BIIE-ETHZ/codeTLM",
    "https://huggingface.co/SFM-BIIE-ETHZ",
  ]);
  assert.equal(second.authors.length, 10, "authors are capped");
});

it("strips versions from old and new identifiers and reads the journal DOI", () => {
  const [oldStyle, numeric] = parseArxivFeed(
    feed(
      { id: "q-bio/0601001v2", extra: "<arxiv:doi>10.1038/ABC</arxiv:doi>" },
      { id: "2612.00010v12" },
    ),
  );
  assert.equal(oldStyle.sourceId, "q-bio/0601001");
  assert.equal(oldStyle.publishedDoi, "10.1038/abc");
  assert.equal(oldStyle.title, "A title over two lines");
  assert.equal(numeric.sourceId, "2612.00010", "trailing zeros survive parsing");
  assert.equal(numeric.publishedDoi, null);
});

it("runs both queries at least 3.1 seconds apart, drops old papers and deduplicates", async () => {
  const network = createFakeNetwork((_url, index) =>
    index === 0
      ? feed({ id: "2612.1v1" }, { id: "2612.2v1", published: "2026-12-16T23:59:59Z" })
      : feed({ id: "2612.1v1" }, { id: "2612.3v1", published: "2026-12-17T00:00:00Z" }),
  );
  const papers = await fetchArxiv({ ...network, now });

  assert.deepEqual(papers.map((paper) => paper.sourceId), ["2612.1", "2612.3"]);
  assert.deepEqual(network.events, ["request", "sleep 3100", "request"]);
  const [bioQuery, aiQuery] = network.requests.map((url) => url.searchParams.get("search_query"));
  assert.equal(bioQuery, "cat:q-bio.*");
  assert.match(aiQuery ?? "", /^\(cat:cs\.LG OR cat:cs\.AI\) AND \(all:protein OR .*all:"single-cell"/);
  assert.equal(network.requests[0].searchParams.get("sortBy"), "submittedDate");
});

it("keeps the same spacing when retrying", async () => {
  const network = createFakeNetwork((_url, index) => (index === 0 ? { status: 503 } : feed()));
  await fetchArxiv({ ...network, now });
  assert.ok(network.sleeps.every((ms) => ms >= 3100));
  assert.equal(network.requests.length, 3);
});

it("turns arXiv's in-band errors and foreign documents into exceptions", () => {
  assert.throws(
    () =>
      parseArxivFeed(
        "<feed><entry><id>http://arxiv.org/api/errors#bad</id><title>Error</title><summary>incorrect id format</summary></entry></feed>",
      ),
    /incorrect id format/,
  );
  assert.throws(() => parseArxivFeed("<html></html>"), /unexpected document/);
});
