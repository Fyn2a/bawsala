import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  APPROACH_LABELS,
  buildHref,
  codeHostLabel,
  doiUrl,
  formatAuthorByline,
  formatDisplayDate,
  formatEditionSummary,
  hasActiveKsaFilters,
  hasActiveRadarFilters,
  ksaHref,
  parseIsoDate,
  parseKsaParams,
  parseRadarParams,
  parseSearchQuery,
  PILLAR_LABELS,
  PUBLICATION_STATUS_LABELS,
  radarHref,
  SEARCH_QUERY_MAX_LENGTH,
  shortTitle,
  SOURCE_LABELS,
} from "./search-params";
import { APPROACH_TYPES, PILLARS, PRIMARY_SOURCES, PUBLICATION_STATUSES } from "./types";

describe("label maps", () => {
  it("label every value of the shared vocabularies", () => {
    assert.deepEqual(Object.keys(PILLAR_LABELS).sort(), [...PILLARS].sort());
    assert.deepEqual(Object.keys(APPROACH_LABELS).sort(), [...APPROACH_TYPES].sort());
    assert.deepEqual(Object.keys(PUBLICATION_STATUS_LABELS).sort(), [...PUBLICATION_STATUSES].sort());
    assert.deepEqual(Object.keys(SOURCE_LABELS).sort(), [...PRIMARY_SOURCES].sort());
    assert.equal(PILLAR_LABELS.desert_agbio, "Desert AgBio");
    assert.equal(APPROACH_LABELS.computational_ai, "Computational / AI");
  });
});

describe("parseIsoDate", () => {
  it("accepts real dates only", () => {
    assert.equal(parseIsoDate("2026-12-19"), "2026-12-19");
    assert.equal(parseIsoDate("2028-02-29"), "2028-02-29");
    for (const bad of ["2026-02-30", "2027-02-29", "0000-01-01", "2026-13-01", "2026-1-01", "20261219", " 2026-12-19", "", undefined]) {
      assert.equal(parseIsoDate(bad), undefined, String(bad));
    }
  });
});

describe("parseSearchQuery", () => {
  it("trims, drops blanks and caps the length by code point", () => {
    assert.equal(parseSearchQuery("  CRISPR  "), "CRISPR");
    assert.equal(parseSearchQuery("   "), undefined);
    assert.equal(parseSearchQuery(undefined), undefined);
    assert.equal(parseSearchQuery("\0 sa\0lt \0"), "salt");
    assert.equal(parseSearchQuery("\0"), undefined);
    assert.equal(parseSearchQuery("x".repeat(500))?.length, SEARCH_QUERY_MAX_LENGTH);

    const emoji = parseSearchQuery("\u{1F9EC}".repeat(250));
    assert.equal(Array.from(emoji ?? "").length, SEARCH_QUERY_MAX_LENGTH);
    assert.ok(!emoji?.endsWith("\uD83E"), "a surrogate pair was split");
  });
});

describe("parseRadarParams", () => {
  it("returns defaults for an empty query string", () => {
    assert.deepEqual(parseRadarParams({}), {
      date: undefined,
      window: undefined,
      pillar: undefined,
      approach: undefined,
      status: undefined,
      code: false,
      q: undefined,
    });
  });

  it("parses every valid value", () => {
    assert.deepEqual(
      parseRadarParams({
        date: "2026-12-19",
        window: "7d",
        pillar: "desert_agbio",
        approach: "hybrid",
        status: "peer_reviewed",
        code: "true",
        q: " date palm ",
      }),
      {
        date: "2026-12-19",
        window: "7d",
        pillar: "desert_agbio",
        approach: "hybrid",
        status: "peer_reviewed",
        code: true,
        q: "date palm",
      },
    );
    assert.equal(parseRadarParams({ code: "1" }).code, true);
  });

  it("falls back on malformed values without throwing", () => {
    assert.deepEqual(
      parseRadarParams({
        date: "yesterday",
        window: "30d",
        pillar: "Genomics",
        approach: "wet-lab",
        status: "published",
        code: "yes",
        q: "",
      }),
      parseRadarParams({}),
    );
  });

  it("keeps the first of repeated keys", () => {
    const params = parseRadarParams({ pillar: ["vaccines", "genomics"], code: ["0", "1"] });
    assert.equal(params.pillar, "vaccines");
    assert.equal(params.code, false);
  });

  it("ignores prototype keys", () => {
    assert.equal(parseRadarParams({ pillar: "constructor" }).pillar, undefined);
    assert.equal(parseRadarParams({ pillar: "toString" }).pillar, undefined);
  });
});

describe("hasActiveRadarFilters", () => {
  it("ignores edition navigation but counts every filter and search", () => {
    assert.equal(hasActiveRadarFilters(parseRadarParams({ date: "2026-12-19", window: "7d" })), false);
    for (const raw of [{ pillar: "vaccines" }, { approach: "hybrid" }, { status: "preprint" }, { code: "1" }, { q: "x" }]) {
      assert.equal(hasActiveRadarFilters(parseRadarParams(raw)), true, JSON.stringify(raw));
    }
  });
});

describe("parseKsaParams", () => {
  it("returns defaults for an empty query string", () => {
    assert.deepEqual(parseKsaParams({}), {
      institution: undefined,
      scope: "biotech",
      pillar: undefined,
      status: undefined,
      range: "30d",
      q: undefined,
      page: 1,
    });
  });

  it("parses every valid value", () => {
    assert.deepEqual(
      parseKsaParams({
        institution: "kfshrc",
        scope: "all",
        pillar: "genomics",
        status: "preprint",
        range: "all",
        q: "variant",
        page: "3",
      }),
      {
        institution: "kfshrc",
        scope: "all",
        pillar: "genomics",
        status: "preprint",
        range: "all",
        q: "variant",
        page: 3,
      },
    );
  });

  it("falls back on malformed values without throwing", () => {
    assert.deepEqual(
      parseKsaParams({ institution: "KAUST", scope: "everything", range: "7d", status: "peer-reviewed" }),
      parseKsaParams({}),
    );
    for (const page of ["0", "-2", "1.5", "2e3", "abc", "", " 2", "9999999", "0x10"]) {
      assert.equal(parseKsaParams({ page }).page, 1, page);
    }
    assert.equal(parseKsaParams({ page: "007" }).page, 7);
  });
});

describe("buildHref", () => {
  it("returns the bare path when every value is empty or default", () => {
    assert.equal(buildHref("/", {}), "/");
    assert.equal(buildHref("/", { a: undefined, b: null, c: "", d: false }), "/");
    assert.equal(buildHref("/x", { page: 1 }, { page: 1 }), "/x");
  });

  it("keeps key order, writes true as 1 and encodes values", () => {
    assert.equal(
      buildHref("/", { pillar: "vaccines", code: true, q: 'date palm & "salt"' }),
      "/?pillar=vaccines&code=1&q=date+palm+%26+%22salt%22",
    );
  });

  it("round-trips through the parsers", () => {
    const params = parseRadarParams({ date: "2026-12-19", pillar: "genomics", approach: "wet_lab", code: "1", q: "a/b?c" });
    const href = radarHref(params);
    const search = new URLSearchParams(href.slice(href.indexOf("?")));
    assert.deepEqual(parseRadarParams(Object.fromEntries(search)), params);
  });
});

describe("radarHref", () => {
  it("drops the date whenever the 7-day window is on", () => {
    assert.equal(radarHref({ date: "2026-12-19", window: "7d" }), "/?window=7d");
    assert.equal(radarHref({ date: "2026-12-19" }), "/?date=2026-12-19");
    assert.equal(radarHref({ code: false }), "/");
  });
});

describe("ksaHref", () => {
  it("omits the default scope, range and page", () => {
    assert.equal(ksaHref({ scope: "biotech", range: "30d", page: 1 }), "/ksa-tracker");
    assert.equal(
      ksaHref({ institution: "kaust", scope: "all", range: "90d", page: 2 }),
      "/ksa-tracker?institution=kaust&scope=all&range=90d&page=2",
    );
  });
});

describe("codeHostLabel", () => {
  it("names known hosts, including subdomains, and falls back to Code", () => {
    assert.equal(codeHostLabel("https://github.com/lab/tool"), "GitHub");
    assert.equal(codeHostLabel("https://www.GitHub.com/lab/tool"), "GitHub");
    assert.equal(codeHostLabel("https://gitlab.com/lab/tool"), "GitLab");
    assert.equal(codeHostLabel("https://huggingface.co/lab/model"), "HuggingFace");
    assert.equal(codeHostLabel("https://zenodo.org/records/1"), "Zenodo");
    assert.equal(codeHostLabel("https://bitbucket.org/lab/tool"), "Code");
    assert.equal(codeHostLabel("https://notgithub.com/lab"), "Code");
    assert.equal(codeHostLabel("not a url"), "Code");
  });
});

describe("formatAuthorByline", () => {
  it("shortens several authors to the first with et al.", () => {
    assert.equal(formatAuthorByline([]), null);
    assert.equal(formatAuthorByline([{ name: " A. Researcher " }]), "A. Researcher");
    assert.equal(formatAuthorByline([{ name: "A. Researcher" }, { name: "B. Other" }]), "A. Researcher et\u00a0al.");
  });
});

describe("formatDisplayDate", () => {
  it("formats the calendar date in either style", () => {
    assert.equal(formatDisplayDate("2026-12-19"), "December 19, 2026");
    assert.equal(formatDisplayDate("2026-01-01", "short"), "Jan 1, 2026");
  });
});

describe("shortTitle", () => {
  it("keeps short titles, drops subtitles and cuts long ones at a word", () => {
    assert.equal(shortTitle(" Date palm genes "), "Date palm genes");
    assert.equal(
      shortTitle("One-pot CRISPR diagnostics: comparative analysis and clinical translation readiness"),
      "One-pot CRISPR diagnostics",
    );
    const cut = shortTitle("Halophyte-derived rhizosphere microbiome transplantation improves salt tolerance");
    assert.equal(cut, "Halophyte-derived rhizosphere microbiome transplantation\u2026");
  });
});

describe("formatEditionSummary", () => {
  it("handles plurals and zeroes", () => {
    assert.equal(formatEditionSummary(8, 3, 1), "8 papers. 3 from tracked Saudi institutions, 1 with public code.");
    assert.equal(formatEditionSummary(1, 0, 0), "1 paper. None from tracked Saudi institutions, none with public code.");
    assert.equal(formatEditionSummary(0, 0, 0), "0 papers.");
  });
});

describe("doiUrl", () => {
  it("escapes everything but the slashes", () => {
    assert.equal(doiUrl("10.1038/s41596-026-01456-5"), "https://doi.org/10.1038/s41596-026-01456-5");
    assert.equal(doiUrl("10.1002/x<1::aid#2>3.0"), "https://doi.org/10.1002/x%3C1%3A%3Aaid%232%3E3.0");
  });
});

describe("hasActiveKsaFilters", () => {
  it("ignores scope, timeframe and page", () => {
    assert.equal(hasActiveKsaFilters(parseKsaParams({ scope: "all", range: "90d", page: "2" })), false);
    for (const raw of [{ institution: "ksu" }, { pillar: "vaccines" }, { status: "preprint" }, { q: "x" }]) {
      assert.equal(hasActiveKsaFilters(parseKsaParams(raw)), true, JSON.stringify(raw));
    }
  });
});
