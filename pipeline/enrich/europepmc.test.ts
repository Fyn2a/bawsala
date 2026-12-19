import assert from "node:assert/strict";
import { it } from "node:test";

import { createFakeNetwork, readFixture } from "../lib/test-helpers";
import { extractCodeUrlsFromJats, findCodeUrlsViaEuropePmc } from "./europepmc";

const DOI = "10.1038/s41586-021-03819-2";
const record = (fields: Record<string, unknown>) => JSON.stringify({ resultList: { result: [fields] } });

it("falls through to the recorded open-access full text", async () => {
  const network = createFakeNetwork((url) =>
    readFixture(url.pathname.endsWith("/search") ? "europepmc-search.json" : "europepmc-fulltext.xml"),
  );
  const urls = await findCodeUrlsViaEuropePmc(`https://doi.org/${DOI}`, network);

  assert.equal(urls[0], "https://github.com/deepmind/alphafold");
  assert.equal(network.requests[0].searchParams.get("query"), `DOI:"${DOI}"`);
  assert.equal(network.requests[0].searchParams.get("resultType"), "core");
  assert.ok(network.requests[1].pathname.endsWith("/PMC8371605/fullTextXML"));
});

it("skips the full text when the abstract already has a link", async () => {
  const network = createFakeNetwork(() =>
    record({ pmcid: "PMC1", isOpenAccess: "Y", abstractText: "See https://github.com/lab/tool." }),
  );
  assert.deepEqual(await findCodeUrlsViaEuropePmc(DOI, network), ["https://github.com/lab/tool"]);
  assert.equal(network.requests.length, 1);
});

it("does not request full text that is closed or absent", async () => {
  for (const fields of [{ pmcid: "PMC1", isOpenAccess: "N" }, { isOpenAccess: "Y" }]) {
    const network = createFakeNetwork(() => record(fields));
    assert.deepEqual(await findCodeUrlsViaEuropePmc(DOI, network), []);
    assert.equal(network.requests.length, 1);
  }
});

it("prefers availability sections and ignores the reference list", () => {
  const cited = `<back><ref-list><ref><ext-link href="https://github.com/cited/tool"/></ref></ref-list></back>`;
  const body = `<body><sec><title>Methods</title><p>We used https://github.com/third/party.</p></sec>`;
  const availability = `<sec><title>Data and <i>Code</i> Availability</title><sec><p>At <ext-link href="https://zenodo.org/records/7"/>.</p></sec></sec>`;

  assert.deepEqual(extractCodeUrlsFromJats(`<article>${body}${availability}</body>${cited}</article>`), [
    "https://zenodo.org/records/7",
  ]);
  assert.deepEqual(extractCodeUrlsFromJats(`<article>${body}</body>${cited}</article>`), [
    "https://github.com/third/party",
  ]);
  assert.deepEqual(extractCodeUrlsFromJats(`<article><body/>${cited}</article>`), []);
});

it("does not join a link to the text after a footnote marker", () => {
  assert.deepEqual(
    extractCodeUrlsFromJats("<article><p>Code: github.com/lab/tool<sup>1</sup>and more</p></article>"),
    ["https://github.com/lab/tool"],
  );
});

it("recognizes sections by type when the title does not say so", () => {
  assert.deepEqual(
    extractCodeUrlsFromJats(
      `<article><body><p>github.com/third/party</p></body><back><notes notes-type="data-availability"><p>github.com/lab/own</p></notes></back></article>`,
    ),
    ["https://github.com/lab/own"],
  );
});

it("returns an empty list on any failure", async () => {
  for (const reply of [
    { status: 404 },
    new TypeError("fetch failed"),
    "not json",
    JSON.stringify({ resultList: { result: [] } }),
  ]) {
    assert.deepEqual(await findCodeUrlsViaEuropePmc(DOI, createFakeNetwork(() => reply)), []);
  }
  const network = createFakeNetwork(() => "");
  assert.deepEqual(await findCodeUrlsViaEuropePmc("not a doi", network), []);
  assert.equal(network.requests.length, 0);
});
