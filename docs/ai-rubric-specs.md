# AI Curation Funnel, KSA Relevance Rubric & Output Contract

- **Project:** BioPulse KSA (`bawsala-bio`)
- **Phase:** Planning (Component Spec 2 — Locked)
- **AI Model:** `gemini-3.5-flash-lite` *(configurable via `GEMINI_MODEL` environment variable)*
- **Validation:** Gemini native structured JSON output (`responseSchema`) validated strictly with Zod
- **Language & Tone:** English-only for v1; **"Scientist/Founder Brief"** technical depth (retains real scientific terminology like *scRNA-seq, LNP, GWAS, CHO titer* while explaining the *so-what* clearly in plain English)

---

## 1. Locked Calibration Decisions

- **Daily Edition Size & Pillar Diversity:** Target **8–12 curated papers/day** in Daily Radar, capped at **max 4–5 papers per single pillar**. Never pad with low-scoring papers on quiet days.
- **KSA Tracker AI Briefs:** OpenAlex papers from KAUST, KFSH&RC, KSU, and KAIMRC receive full AI briefs when they have abstracts and fit ≥1 biotech pillar.
- **Europe PMC Code-Link Enrichment:** Included in v1 to recover GitHub/code links located in *Code/Data Availability* sections or open-access full-text XML.

---

## 2. Planned Repository Paths (Pipeline AI & Enrichment)

| Path | Purpose |
| :--- | :--- |
| `pipeline/ai/prompts.ts` | Versioned triage & deep-analysis prompts + anchored KSA rubric |
| `pipeline/ai/schemas.ts` | Strict Zod schemas & Gemini `responseSchema` definitions |
| `pipeline/ai/processor.ts` | Stage 2 triage, ranking/diversity selector, Stage 3 structured extraction |
| `pipeline/enrich/europepmc.ts` | Deterministic DOI lookup in Europe PMC for code/data availability URLs |

---

## 3. The 3-Stage Curation Pipeline (Daily Radar)

```text
Raw Fetches (~300–1,000+ papers/day across bioRxiv, medRxiv, PubMed, arXiv)
   │
   ▼  STAGE 1: Deterministic Pre-Filter ($0, milliseconds)
      • Drop missing/short abstracts (< 80 words)
      • Drop noise: Editorials, Letters, Corrections, Retractions, Case Reports,
        conference abstracts, study protocols, systematic reviews, meta-analyses
        (genome-wide meta-analyses are kept)
      • Require pillar keywords from every source: one in the title, or two of the
        same topic in title + abstract. Subject categories are not used
      • Cap per source (bioRxiv 35, medRxiv 15, PubMed 30, arXiv 20), taking pillars
        in turn so one large field cannot flood Stage 2
      → ~50–100 candidates/day
   │
   ▼  STAGE 2: Fast LLM Triage (gemini-3.5-flash-lite, low-token JSON)
      • Evaluates each candidate on:
          1. Biotech / pillar fit (subset of the 4 pillars)
          2. KSA Relevance Score (1–5 anchored rubric)
          3. Scientific / Translational Significance (1–5)
      • Rejects anything with KSA Relevance < 3 or no pillar fit
      • Composite ranking: 0.55 × KSA_Relevance + 0.45 × Significance
        (+ slight tie-breaker boost for KSA institutional authors or detected code links)
      • Applies pillar diversity cap (max 4–5 per single pillar)
      → Top 8–12 papers/day selected for the Daily Radar Edition
   │
   ▼  STAGE 3: Code Enrichment + Deep Intelligence Brief (Top 8–12 only)
      • Step 3a (Deterministic): Regex-extract GitHub/GitLab/HuggingFace/Zenodo URLs
        from abstract → if none found, query Europe PMC by DOI to check parsed
        Data/Code Availability sections & OA full-text XML
      • Step 3b (gemini-3.5-flash-lite, strict JSON schema):
        Generate structured brief (findings, why it matters, methods/AI tools,
        approach type, 1–2 primary pillars, concrete KSA tie-in)
```

### Parallel Path for KSA Research Tracker (OpenAlex)
- All Life & Health Sciences works (`type:article|preprint`, `primary_topic.domain.id:1|4`) from **KAUST, KFSH&RC, KSU, and KAIMRC** are stored in `papers` + `paper_institutions`.
- Papers **with an abstract** (excluding routine single-patient case reports/editorials) pass through **Stage 2 triage**:
  - **Matches ≥1 biotech pillar:** Receives a full **Stage 3 AI brief** (`triage_status = 'ksa_only'`, or `'selected'` if also chosen for Daily Radar).
  - **General life/health science outside the 4 pillars:** Retained in Postgres under the optional **"All Life & Health Sciences"** KSA Tracker toggle without cluttering the default biotech feed or spending Stage 3 tokens.
- Paywalled journal articles with `abstract: null` in OpenAlex display clean bibliographic metadata in the KSA Tracker without hallucinated AI summaries.

---

## 4. The Four Saudi Biotech Pillars

1. **`genomics`** — Population/clinical genomics (especially Arab/MENA/consanguineous cohorts, rare Mendelian & recessive disorders, newborn/carrier screening), pharmacogenomics, single-cell/spatial omics, CRISPR/gene editing & gene therapy, DNA/RNA foundation models, variant-effect prediction.
2. **`biomanufacturing`** — Cell-line engineering (CHO, microbial, yeast, cell-free), upstream/downstream bioprocessing, biosimilars & monoclonal antibodies, recombinant proteins, metabolic engineering, AI-guided enzyme/protein design for industrial biocatalysis, scale-up/GMP optimization.
3. **`vaccines`** — mRNA/LNP, viral-vector & subunit platforms, novel adjuvants, AI-assisted antigen/immunogen design, **thermostable/cold-chain-resilient formulations**, and high-priority regional/global pathogens (MERS-CoV, RSV, dengue, influenza, AMR bacteria, pandemic preparedness).
4. **`desert_agbio`** — Heat, drought, and salinity tolerance in crops; halophytes & arid-region crops (date palm, wheat, barley, sorghum); arid soil/rhizosphere microbiomes; saline-water/controlled-environment agriculture; microalgae & aquaculture biotech; plant CRISPR editing for abiotic stress.

---

## 5. Anchored KSA Relevance Rubric (`1–5`) & Guardrails

### Relevance Scale
- **5 — Direct KSA/MENA Impact:** Directly studies KSA/MENA cohorts, endemic diseases (e.g., MERS, Arab genetic variants), arid/saline agriculture, thermostable biologics/vaccines, **or** includes a KSA institutional co-author.
- **4 — High Strategic Transferability:** Advances one of the 4 pillars with an actionable open-source tool, AI model, assay, or translational breakthrough a KSA lab or biotech startup can adopt directly.
- **3 — Solid Pillar Fit (Foundational):** Meaningful research inside one of the 4 pillars, though earlier-stage or broadly applicable. *(Minimum cutoff for Daily Radar.)*
- **2 — Tangential:** General biology/medicine with weak connection to the 4 pillars. *(Rejected from Radar.)*
- **1 — Out of Scope:** Unrelated clinical case report, behavioral survey, or non-biotech topic. *(Rejected.)*

### Hard Anti-Hallucination & Anti-Fluff Prompt Rules
1. **Banned Clichés:** Strictly forbid generic filler such as *"aligns with Vision 2030"* or *"supports Saudi Arabia's National Biotechnology Strategy"*. `ksa_relevance_reason` must cite a **concrete scientific, clinical, agricultural, or operational mechanism** (e.g., *"Thermostable lyophilized LNP formulation remains stable at 37°C, directly reducing cold-chain costs for MENA vaccine distribution"*).
2. **Zero Invented Code Links:** GitHub/GitLab/HuggingFace/Zenodo URLs are extracted **deterministically in TypeScript** (abstract regex + Europe PMC lookup). The LLM is never allowed to generate URLs from memory; any URL kept must exist verbatim in the fetched source text or Europe PMC response.
3. **Honest Method Reporting:** If experimental protocols or AI tools are not explicitly named in the abstract, return `stated_in_abstract: false` with empty arrays rather than guessing standard lab techniques.

---

## 6. Strict Structured Output Contracts (Zod + Gemini `responseSchema`)

### Stage 2: Triage Output
```ts
type PaperTriageOutput = {
  is_biotech_relevant: boolean;
  pillars: Array<"genomics" | "biomanufacturing" | "vaccines" | "desert_agbio">; // 0–2 pillars
  ksa_relevance_score: 1 | 2 | 3 | 4 | 5;
  scientific_significance_score: 1 | 2 | 3 | 4 | 5;
  one_line_reason: string; // max ~20 words, concrete justification
};
```

### Stage 3: Deep Intelligence Brief Output
```ts
type PaperAnalysisOutput = {
  summary_what_found: string;          // 2–3 crisp sentences on core finding/artifact
  summary_why_matters: string;         // 1–2 sentences on scientific/translational impact
  approach_type: "wet_lab" | "computational_ai" | "hybrid";
  pillars: Array<"genomics" | "biomanufacturing" | "vaccines" | "desert_agbio">; // 1–2 primary pillars max
  methods_and_tools: {
    experimental_methods: string[];    // e.g. ["Prime editing", "scRNA-seq", "CHO fed-batch"]
    ai_models_tools: string[];         // e.g. ["ESM-2", "AlphaFold3", "Scanpy"]
    stated_in_abstract: boolean;       // false -> UI shows "Details not stated in abstract"
  };
  ksa_relevance_score: 1 | 2 | 3 | 4 | 5;
  ksa_relevance_reason: string;        // 1–2 concrete sentences, zero generic filler
};
```

*(Capping `pillars` at 1–2 primary pillars prevents tag-spam and keeps Daily Radar and KSA Tracker filtering sharp.)*

---

## 7. Operational Cost & Resilience Guardrails

- **Hard Per-Run Caps (Configurable Constants):**
  - `MAX_RADAR_TRIAGE_PER_RUN = 120`
  - `MAX_RADAR_SELECTED_PER_DAY = 12`
  - `MAX_KSA_TRIAGE_PER_RUN = 60`
  - `MAX_KSA_ANALYZED_PER_RUN = 30`
- **Retry & Partial-Batch Resilience:** Exponential backoff (max 3 retries) on Gemini `429/5xx`. If an individual paper fails analysis, log the error in `pipeline_runs.error_summary` and continue the batch (`status = 'partial'`) rather than failing the day's edition.
- **Auditability & Versioning:** Every `paper_analyses` row records `prompt_version` (e.g., `"v1.0"`) and `model_used` (`"gemini-3.5-flash-lite"`), while `pipeline_runs` logs exact `input_tokens` and `output_tokens` per run.
- **Expected Cost *(assumption to verify during M3 test run)*:** ~150–250K tokens/day on `gemini-3.5-flash-lite` should keep monthly LLM spend in the single-digit dollar range.
