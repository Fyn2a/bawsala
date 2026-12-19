import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makePaper } from "./lib/test-helpers";
import type { RawPaper } from "./lib/types";
import { planUpserts, type StoredPaper } from "./merge";

/** The row a paper would become, as if it had been loaded earlier. */
function stored(overrides: Partial<RawPaper> = {}, feed: "daily_radar" | "ksa_tracker" = "daily_radar"): StoredPaper {
  return planUpserts([makePaper(overrides)], [], feed).inserts[0];
}

const fromOpenAlex = (overrides: Partial<RawPaper> = {}) =>
  makePaper({ primarySource: "openalex", sourceId: "W1", ksaInstitutionSlugs: ["kaust"], ...overrides });

describe("inserting", () => {
  it("sets feed flags from the feed and the institutions", () => {
    const radar = planUpserts([makePaper()], [], "daily_radar");
    assert.equal(radar.newCount, 1);
    assert.deepEqual([radar.inserts[0].inDailyRadar, radar.inserts[0].inKsaTracker], [true, false]);

    const ksa = planUpserts([fromOpenAlex({ ksaInstitutionSlugs: ["kaust", "ksu"] })], [], "ksa_tracker");
    assert.deepEqual([ksa.inserts[0].inDailyRadar, ksa.inserts[0].inKsaTracker], [false, true]);
    assert.deepEqual(ksa.links, [
      { paperId: ksa.inserts[0].id, slug: "kaust" },
      { paperId: ksa.inserts[0].id, slug: "ksu" },
    ]);

    const radarWithSaudiAuthor = planUpserts([makePaper({ ksaInstitutionSlugs: ["ksu"] })], [], "daily_radar");
    assert.equal(radarWithSaudiAuthor.inserts[0].inKsaTracker, true);
  });

  it("merges duplicates within one batch into a single insert", () => {
    const plan = planUpserts(
      [makePaper(), fromOpenAlex({ codeUrls: ["https://github.com/a/b"] })],
      [],
      "ksa_tracker",
    );
    assert.deepEqual([plan.newCount, plan.mergedCount, plan.updates.length], [1, 1, 0]);
    assert.deepEqual(plan.inserts[0].codeUrls, ["https://github.com/a/b"]);
    assert.equal(plan.links[0].paperId, plan.inserts[0].id);
  });
});

describe("re-running", () => {
  it("changes nothing when the same batch arrives again", () => {
    const batch = [makePaper(), fromOpenAlex({ doi: "10.1000/other", title: "Another paper about camel genomes" })];
    const first = planUpserts(batch, [], "ksa_tracker");
    const second = planUpserts(batch, first.inserts, "ksa_tracker");
    assert.deepEqual([second.newCount, second.mergedCount], [0, 2]);
    assert.deepEqual(second.updates, []);
  });
});

describe("cross-feed merge", () => {
  it("adds the tracker flag and links, and keeps the radar flag", () => {
    const row = stored();
    const plan = planUpserts([fromOpenAlex()], [row], "ksa_tracker");
    assert.equal(plan.newCount, 0);
    assert.deepEqual(plan.updates, [{ id: row.id, patch: { inKsaTracker: true } }]);
    assert.deepEqual(plan.links, [{ paperId: row.id, slug: "kaust" }]);
  });

  it("works in the other direction too", () => {
    const row = stored({ primarySource: "openalex", sourceId: "W1" }, "ksa_tracker");
    const plan = planUpserts([makePaper()], [row], "daily_radar");
    assert.deepEqual(plan.updates, [{ id: row.id, patch: { inDailyRadar: true } }]);
  });

  it("unites code links and fills only empty fields", () => {
    const row = stored({ abstract: null, codeUrls: ["https://github.com/A/b"] });
    const plan = planUpserts(
      [
        makePaper({
          abstract: "New abstract",
          title: "A changed title",
          publishedDoi: "10.1038/x",
          codeUrls: ["https://github.com/a/B", "https://zenodo.org/records/1"],
        }),
      ],
      [row],
      "daily_radar",
    );
    assert.deepEqual(plan.updates[0].patch, {
      abstract: "New abstract",
      publishedDoi: "10.1038/x",
      codeUrls: ["https://github.com/A/b", "https://zenodo.org/records/1"],
    });
  });

  it("never replaces existing values", () => {
    const row = stored({ publishedDoi: "10.1038/x" });
    const plan = planUpserts([makePaper({ abstract: "Other", publishedDoi: "10.1038/y" })], [row], "daily_radar");
    assert.deepEqual(plan.updates, []);
  });

  it("matches by source ID and backfills the DOI", () => {
    const row = stored({ primarySource: "pubmed", sourceId: "42", doi: null });
    const plan = planUpserts(
      [makePaper({ primarySource: "pubmed", sourceId: "42", doi: "10.1000/new", title: "Changed" })],
      [row],
      "daily_radar",
    );
    assert.deepEqual(plan.updates[0].patch, { doi: "10.1000/new" });
  });

  it("finds a row by a DOI backfilled earlier in the same batch", () => {
    const row = stored({ primarySource: "pubmed", sourceId: "42", doi: null });
    const plan = planUpserts(
      [
        makePaper({ primarySource: "pubmed", sourceId: "42", doi: "10.1000/new" }),
        makePaper({ primarySource: "arxiv", sourceId: "2612.1", doi: "10.1000/new", title: "Unrelated title" }),
      ],
      [row],
      "daily_radar",
    );
    assert.equal(plan.newCount, 0);
  });
});

describe("preprint lifecycle", () => {
  it("upgrades on a matching DOI and never downgrades", () => {
    const preprint = stored();
    const upgrade = planUpserts([makePaper({ publicationStatus: "peer_reviewed" })], [preprint], "daily_radar");
    assert.deepEqual(upgrade.updates[0].patch, { publicationStatus: "peer_reviewed" });

    const article = stored({ publicationStatus: "peer_reviewed" });
    assert.deepEqual(planUpserts([makePaper()], [article], "daily_radar").updates, []);
  });

  it("joins the journal article to the preprint through publishedDoi", () => {
    const row = stored({ publishedDoi: "10.1038/journal" });
    const article = makePaper({
      primarySource: "pubmed",
      sourceId: "42",
      doi: "10.1038/journal",
      title: "Retitled for the journal",
      publicationStatus: "peer_reviewed",
    });
    const plan = planUpserts([article], [row], "daily_radar");
    assert.deepEqual(plan.updates, [{ id: row.id, patch: { publicationStatus: "peer_reviewed" } }]);
  });

  it("joins a late preprint to the stored article without pointing the article at itself", () => {
    const row = stored({ doi: "10.1038/journal", sourceId: "42", primarySource: "pubmed", publicationStatus: "peer_reviewed" });
    const plan = planUpserts([makePaper({ publishedDoi: "10.1038/journal" })], [row], "daily_radar");
    assert.deepEqual([plan.newCount, plan.updates.length], [0, 0]);
  });
});

describe("title fallback", () => {
  const withoutDoi = { primarySource: "pubmed", sourceId: "42", doi: null } as const;

  it("matches formatting variants when either side lacks a DOI", () => {
    const title = "DROUGHT tolerance loci in Arabian <i>date palm</i> cultivars.";
    assert.equal(planUpserts([makePaper({ ...withoutDoi, title })], [stored()], "daily_radar").newCount, 0);

    const row = stored(withoutDoi);
    const plan = planUpserts([makePaper({ title })], [row], "daily_radar");
    assert.deepEqual(plan.updates, [{ id: row.id, patch: { doi: makePaper().doi } }]);
  });

  it("does not match papers with two different DOIs", () => {
    const plan = planUpserts([makePaper({ doi: "10.1000/b", sourceId: "b" })], [stored()], "daily_radar");
    assert.equal(plan.newCount, 1);
  });

  it("does not match short titles or papers published far apart", () => {
    const title = "Abstract Supplement: Drug Development";
    assert.equal(planUpserts([makePaper({ ...withoutDoi, title })], [stored({ title })], "daily_radar").newCount, 1);

    const old = stored({ publishedAt: "2026-06-01" });
    assert.equal(planUpserts([makePaper(withoutDoi)], [old], "daily_radar").newCount, 1);
  });

  it("does not upgrade the status on a title match alone", () => {
    const article = makePaper({ ...withoutDoi, publicationStatus: "peer_reviewed" });
    assert.deepEqual(planUpserts([article], [stored()], "daily_radar").updates, []);
  });
});
