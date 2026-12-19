import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  cleanText,
  decodeEntities,
  extractCodeUrls,
  mergeCodeUrls,
  normalizeDoi,
  normalizeTitle,
  reconstructAbstract,
} from "./normalize";

describe("normalizeDoi", () => {
  it("strips every supported prefix, whitespace and case", () => {
    for (const raw of [
      "10.1038/S41586-021-03819-2",
      "  https://doi.org/10.1038/s41586-021-03819-2 ",
      "http://doi.org/10.1038/s41586-021-03819-2",
      "https://dx.doi.org/10.1038/s41586-021-03819-2",
      "http://dx.doi.org/10.1038/s41586-021-03819-2",
      "doi:10.1038/s41586-021-03819-2",
      "DOI: 10.1038/s41586-021-03819-2",
    ]) {
      assert.equal(normalizeDoi(raw), "10.1038/s41586-021-03819-2", raw);
    }
  });

  it("returns null for empty or malformed input", () => {
    for (const raw of [null, undefined, "", "  ", "NA", "10.12/abc", "10.1038/", "PMC123", "10.1038/a b"]) {
      assert.equal(normalizeDoi(raw), null, String(raw));
    }
  });
});

describe("cleanText", () => {
  it("removes markup without splitting words, and separates block elements", () => {
    assert.equal(
      cleanText("<jats:p>CO<sub>2</sub> uptake</jats:p><jats:p>in <i>E. coli</i></jats:p>"),
      "CO2 uptake in E. coli",
    );
  });

  it("keeps bare comparison signs", () => {
    assert.equal(cleanText("p<0.05 and n>30, a &lt; b"), "p<0.05 and n>30, a < b");
  });

  it("decodes numeric and named entities and leaves unknown ones", () => {
    assert.equal(decodeEntities("&#946;&#x3b2;&beta; &amp; &unknown;"), "βββ & &unknown;");
  });
});

describe("normalizeTitle", () => {
  it("gives equal keys for the same title in different formatting", () => {
    assert.equal(
      normalizeTitle("<i>CRISPR</i>\u2013Cas9  editing of T-cells &amp; NK cells."),
      normalizeTitle("CRISPR-Cas9 Editing of T cells & NK Cells"),
    );
  });

  it("keeps non-Latin letters", () => {
    assert.equal(normalizeTitle("TNF-α, Île"), "tnf α île");
  });
});

describe("extractCodeUrls", () => {
  it("finds every supported host and strips trailing punctuation", () => {
    const text =
      "Code (https://github.com/owner/repo.git), http://www.gitlab.com/group/sub/tool; " +
      "weights [huggingface.co/org/model]. Data: https://zenodo.org/record/12345.";
    assert.deepEqual(extractCodeUrls(text), [
      "https://github.com/owner/repo",
      "https://gitlab.com/group/sub/tool",
      "https://huggingface.co/org/model",
      "https://zenodo.org/records/12345",
    ]);
  });

  it("reduces deep links to the repository", () => {
    assert.deepEqual(
      extractCodeUrls(
        "https://github.com/a/b/tree/main/src https://gitlab.com/g/p/-/blob/main/x.py " +
          "https://huggingface.co/datasets/org/data/tree/main https://zenodo.org/records/99/files/x.zip",
      ),
      [
        "https://github.com/a/b",
        "https://gitlab.com/g/p",
        "https://huggingface.co/datasets/org/data",
        "https://zenodo.org/records/99",
      ],
    );
  });

  it("deduplicates ignoring case and handles Markdown and LaTeX forms", () => {
    assert.deepEqual(
      extractCodeUrls("[https://github.com/A/My_Repo](https://github.com/a/my_repo) \\url{github.com/A/My\\_Repo}"),
      ["https://github.com/A/My_Repo"],
    );
  });

  it("ignores links that are not repositories", () => {
    for (const text of [
      "https://github.com/owner",
      "https://gist.github.com/owner/abc",
      "https://notgithub.com/owner/repo",
      "https://github.com/topics/genomics",
      "https://huggingface.co/papers/2612.1",
      "https://zenodo.org/communities/x",
      "",
      null,
      undefined,
    ]) {
      assert.deepEqual(extractCodeUrls(text), [], String(text));
    }
  });

  it("mergeCodeUrls keeps first-seen order and spelling", () => {
    assert.deepEqual(mergeCodeUrls(["https://github.com/A/b"], ["https://github.com/a/B", "https://github.com/c/d"]), [
      "https://github.com/A/b",
      "https://github.com/c/d",
    ]);
  });
});

describe("reconstructAbstract", () => {
  it("orders words by position, including repeated words", () => {
    assert.equal(
      reconstructAbstract({ genome: [1, 4], The: [0], of: [2], the: [3], "10": [5] }),
      "The genome of the genome 10",
    );
  });

  it("returns null when there is nothing to rebuild", () => {
    assert.equal(reconstructAbstract(null), null);
    assert.equal(reconstructAbstract(undefined), null);
    assert.equal(reconstructAbstract({}), null);
  });
});
