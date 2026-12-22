// Shared mockup behaviour: URL-synced filters, search and edition state.
// Each page supplies window.render(papers, state).
(() => {
  const L = {
    pillar: { all: "All pillars", genomics: "Genomics", biomanufacturing: "Biomanufacturing", vaccines: "Vaccines", desert_agbio: "Desert AgBio" },
    approach: { all: "All approaches", wet_lab: "Wet-lab", computational_ai: "Computational / AI", hybrid: "Hybrid" },
    status: { all: "Any status", peer_reviewed: "Peer-reviewed", preprint: "Preprint" }
  };
  const EDITIONS = { "2026-12-21": "Monday 21 December 2026", "2026-12-20": "Sunday 20 December 2026" };
  const DAYS = Object.keys(EDITIONS);
  const DEFAULTS = { pillar: "all", approach: "all", status: "all", code: "", q: "", edition: DAYS[0], range: "", paper: "" };
  const FILTERS = ["pillar", "approach", "status", "code", "q"];
  const S = { ...DEFAULTS };
  new URLSearchParams(location.search).forEach((v, k) => { if (k in S) S[k] = v; });

  const inEdition = p => S.range === "7d" || p.ed === S.edition;
  const matches = (p, skip) => inEdition(p)
    && (skip === "pillar" || S.pillar === "all" || p.pillars.includes(S.pillar))
    && (skip === "approach" || S.approach === "all" || p.approach === S.approach)
    && (skip === "status" || S.status === "all" || p.status === S.status)
    && (skip === "code" || !S.code || p.code)
    && (!S.q || [p.title, p.found, p.author, p.journal, ...p.methods, ...p.tools, ...p.ksa].join(" ").replace(/\*/g, "").toLowerCase().includes(S.q.toLowerCase()));
  const has = { pillar: (p, v) => p.pillars.includes(v), approach: (p, v) => p.approach === v, status: (p, v) => p.status === v, code: p => !!p.code };
  const count = (key, val) => PAPERS.filter(p => matches(p, key) && (val === "all" || has[key](p, val))).length;
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const arrow = '<svg class="ext" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><path d="M2 8 8 2M3.2 2H8v4.8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

  const M = window.M = {
    L, S, EDITIONS, count, arrow, esc,
    fmt: s => esc(s).replace(/\*(.+?)\*/g, "<em>$1</em>"),
    code: p => p.code ? '<span class="gh">GitHub</span>' : "",
    select: (key, label) => `<label class="select"><span>${label}</span><select data-key="${key}">${Object.entries(L[key]).map(([v, t]) =>
      `<option value="${v}" ${S[key] === v ? "selected" : ""}>${v === "all" ? "All" : t} (${count(key, v)})</option>`).join("")}</select></label>`,
    results: n => M.dirty() && n ? `<div class="results">Showing ${n} of ${PAPERS.filter(inEdition).length} papers ${M.reset()}</div>` : "",
    statusTag: p => `<span class="status ${esc(p.status)}">${L.status[p.status]}</span>`,
    inst: p => p.ksa.map(k => `<span class="inst">${esc(k)}</span>`).join(""),
    pills: p => p.pillars.map(k => `<span class="pillar ${k}">${L.pillar[k]}</span>`).join(""),
    chips: list => list.map(t => `<span class="chip">${esc(t)}</span>`).join(""),
    links: p => `<a class="full" href="#${esc(p.id)}">Full brief</a><a href="https://doi.org/${esc(p.doi)}">Source ${arrow}</a>${p.code ? `<a href="${esc(p.code)}">GitHub ${arrow}</a>` : ""}`,
    meter: n => `<span class="meter" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</span>`,
    options: key => Object.entries(L[key]).map(([v, t]) =>
      `<button type="button" data-set="${key}" data-val="${v}" aria-pressed="${S[key] === v}"><span>${t}</span><b>${count(key, v)}</b></button>`).join(""),
    codeToggle: () => `<button type="button" class="code" role="switch" data-toggle="code" aria-checked="${!!S.code}"><i></i><span>Has code / GitHub</span></button>`,
    rangeToggle: () => `<button type="button" class="range" data-toggle="range" aria-pressed="${S.range === "7d"}">Latest 7 days</button>`,
    edTitle: () => S.range === "7d" ? "Latest 7 days" : EDITIONS[S.edition],
    step: () => {
      const i = DAYS.indexOf(S.edition), off = S.range === "7d";
      const icon = d => `<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
      return `<button type="button" data-step="1" aria-label="Previous edition" ${off || i >= DAYS.length - 1 ? "disabled" : ""}>${icon("M6.5 1.5 3 5l3.5 3.5")}Prev</button>`
        + `<button type="button" data-step="-1" aria-label="Next edition" ${off || i <= 0 ? "disabled" : ""}>Next${icon("M3.5 1.5 7 5 3.5 8.5")}</button>`;
    },
    summary: () => {
      const a = PAPERS.filter(inEdition), n = a.filter(p => p.ksa.length).length, c = a.filter(p => p.code).length;
      return `${a.length} papers. ${n || "None"} from tracked Saudi institutions, ${c || "none"} with public code.`;
    },
    dirty: () => FILTERS.some(k => S[k] !== DEFAULTS[k]),
    reset: () => M.dirty() ? '<button type="button" class="reset" data-reset>Clear filters</button>' : "",
    empty: '<div class="empty"><h2>No papers match these filters</h2><p>Clear the filters, or look across the latest 7 days.</p><button type="button" data-reset>Clear filters</button></div>'
  };

  M.draw = () => {
    const u = new URLSearchParams();
    for (const k in S) if (S[k] !== DEFAULTS[k]) u.set(k, S[k]);
    try { history.replaceState(null, "", (u.toString() ? "?" + u : location.pathname) + location.hash); } catch { /* sandboxed preview */ }
    const f = document.activeElement?.dataset ?? {};
    const sel = f.key ? `[data-key="${f.key}"]` : f.set ? `[data-set="${f.set}"][data-val="${f.val}"]` : f.toggle ? `[data-toggle="${f.toggle}"]` : f.step ? `[data-step="${f.step}"]` : f.paper ? `[data-paper="${f.paper}"]` : null;
    window.render(PAPERS.filter(p => matches(p)).sort((a, b) => b.score - a.score), S);
    if (sel) document.querySelector(sel)?.focus({ preventScroll: true });
  };

  document.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.set) S[d.set] = d.val;
    else if (d.toggle === "code") S.code = S.code ? "" : "true";
    else if (d.toggle === "range") S.range = S.range ? "" : "7d";
    else if (d.step) S.edition = DAYS[DAYS.indexOf(S.edition) + Number(d.step)];
    else if (d.paper) S.paper = d.paper;
    else if ("reset" in d) { FILTERS.forEach(k => { S[k] = DEFAULTS[k]; }); document.querySelector("#q").value = ""; }
    else return;
    M.draw();
  });
  document.addEventListener("change", e => {
    const k = e.target.dataset.key;
    if (k) { S[k] = e.target.value; M.draw(); }
  });
  document.addEventListener("DOMContentLoaded", () => {
    const q = document.querySelector("#q");
    q.value = S.q;
    q.addEventListener("input", () => { S.q = q.value.trim(); M.draw(); });
    M.draw();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "/" && document.activeElement?.id !== "q") { e.preventDefault(); document.querySelector("#q").focus(); }
  });
})();
