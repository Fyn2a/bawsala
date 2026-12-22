# UI-UX Design Specification

- **Project:** Bawsala SA (`bawsala-bio`, formerly BioPulse KSA)
- **Phase:** Planning (Component Spec 3)
- **Target Scope:** v1 MVP — English-only, read-only public web app, no authentication, SNIH funding tracker excluded
- **Frontend Stack:** Next.js (App Router) + TypeScript + Tailwind CSS, deployed on Vercel

---

## 1. Core Product Questions & Design Philosophy

Every view is structured to help biotech founders, PIs, postdocs, researchers, and students in KSA/MENA answer three core questions rapidly:
1. **What was found, and why does it matter?**
2. **What experimental methods, AI models, or computational tools were used?** *(Including verified GitHub/code links when available.)*
3. **How relevant is the research to Saudi Arabia's biotechnology priorities?**

### v1 UX Principles
- **Editorial Intelligence Feed (Not a Bloated SaaS Dashboard):** Aim for *Nature Briefing* meets *AlphaXiv*—high signal density, crisp typography, scannable in under 3 minutes.
- **URL-Driven Filtering (`searchParams`):** All filters and search state live in the URL query string (e.g., `/?pillar=vaccines&approach=hybrid&code=true`). Next.js Server Components query PostgreSQL directly with no client-side state sprawl, and every filtered view is immediately shareable with labmates or co-founders.
- **Unmistakable Scientific Trust Signals:**
  - Visually distinct badges separate **Peer-Reviewed** publications from **Preprints** on every card and detail page.
  - Every detail page includes a collapsible **Original Abstract** so researchers can verify the AI brief against primary source text in one click.
  - When experimental methods or code links are not stated in the abstract/enrichment data, the UI says so explicitly rather than fabricating details.

---

## 2. Planned Repository Paths (UI Layer)

| Path | Purpose |
| :--- | :--- |
| `src/app/page.tsx` | Daily Radar (editions, filters, full-text search) |
| `src/app/papers/[id]/page.tsx` | Full Paper Intelligence Brief |
| `src/app/ksa-tracker/page.tsx` | KSA Research Tracker (KAUST, KFSH&RC, KSU, KAIMRC) |
| `src/components/` | Shared `PaperCard`, filter bars, status/pillar/institution badges, navigation bar |

---

## 3. Route Specifications (3 Routes Total for v1)

### Route 1: `/` — Daily Radar
- **Top Navigation Bar:**
  - Bawsala SA logo, two primary links (`Daily Radar`, `KSA Research Tracker`), and a global keyword search input (backed by Postgres full-text search).
- **Edition Controls:**
  - Displays the latest Daily Edition date with `← Prev / Next →` day navigation.
  - Includes a **`Latest 7 Days`** toggle so visitors on quiet weekend days never land on a sparse screen.
- **URL-Synced Filter Bar:**
  - **Pillar:** `All` · `Genomics` · `Biomanufacturing` · `Vaccines` · `Desert AgBio`
  - **Approach:** `All` · `Wet-Lab` · `Computational / AI` · `Hybrid`
  - **Status:** `All` · `Peer-Reviewed` · `Preprint`
  - **Toggle:** `Has Code / GitHub`
- **Paper Intelligence Card (`PaperCard` — Single-Column Editorial Layout):**
  - **Badge Strip:** Distinct status badge (e.g., green `Peer-Reviewed` vs. amber `Preprint`), approach badge, 1–2 pillar pills, `GitHub` badge (if verified `code_urls` exist), and KSA institution badge(s) if co-authored by KAUST/KFSH&RC/KSU/KAIMRC.
  - **Header:** Paper title (links to `/papers/[id]`) + source/journal name, publication date, first author *et al.*
  - **Core Brief:** *"What was found"* (2–3 sentences) + compact highlighted **KSA Relevance** callout line with anchored score (`4/5` or `5/5`).
  - **Footer Strip:** Top 3–4 extracted method/AI tool chips + direct links (`Source ↗`, `GitHub ↗`, `Full Brief →`).

### Route 2: `/papers/[id]` — Full Intelligence Brief
Maps 1-to-1 to the three core product questions in a clean reading layout:
- **Header:**
  - Full title, authors (first 10 + *et al.*), journal/server, published date, DOI, and KSA institution badges (if applicable).
  - **Prominent Preprint Notice Banner** when `publication_status === 'preprint'` (including a link to `published_doi` if the preprint has since been published in a peer-reviewed journal).
- **Section 1 — What Was Found & Why It Matters:**
  - Renders `summary_what_found` and `summary_why_matters`.
- **Section 2 — Experimental Methods, AI Models & Code:**
  - Separate chip groups for **Experimental Methods** and **AI Models / Computational Tools**.
  - Verified clickable **Code / Repository Links** (GitHub, GitLab, HuggingFace, Zenodo).
  - If `methods_and_tools.stated_in_abstract === false`, explicitly displays: *"Detailed experimental methods were not stated in the abstract—refer to the full paper."*
- **Section 3 — Saudi Biotech Relevance:**
  - Anchored score (`X/5`), concrete `ksa_relevance_reason` (free of generic filler), and Pillar badges.
- **Trust & Transparency Footer:**
  - Collapsible **Original Abstract** (1-click verification against source text).
  - Metadata line: `Analyzed with gemini-3.5-flash-lite · Prompt v1.0 · Ingested from <source>`.

### Route 3: `/ksa-tracker` — KSA Research Tracker
- **Institutional Summary Strip (4 Interactive Stat Cards):**
  - Rolling 30-day publication counts for **KAUST**, **KFSH&RC**, **KSU**, and **KAIMRC**.
  - Clicking any card filters the feed to that institution via URL `searchParams`.
- **URL-Synced Filter Bar:**
  - **Institution:** `All` · `KAUST` · `KFSH&RC` · `KSU` · `KAIMRC`
  - **Scope Toggle:** `Biotech Pillars (Default)` vs. `All Life & Health Sciences` *(keeps the default view sharply focused on biotech while permitting full institutional inspection)*.
  - **Additional Filters:** Pillar, Status (`Peer-Reviewed` / `Preprint`), and Timeframe (`30d` / `90d` / `All`).
- **Feed & Shared Card Component:**
  - Reuses the exact `PaperCard` component from Daily Radar for analyzed biotech papers, automatically displaying **multiple KSA institution badges** when institutions collaborate (e.g., `KAUST` + `KFSH&RC`).
  - For papers lacking abstracts in OpenAlex or falling outside the 4 biotech pillars (when viewing `All Life & Health`), renders a clean compact bibliographic card with zero fabricated AI fields.

---

## 4. Open Questions Carried Forward

1. **Brand / Display Name (resolved):** The product is **Bawsala SA** (بوصلة). The logo and visual design are specified in [`design/ui-specs.md`](../design/ui-specs.md).
2. **Component Spec 3 Sign-Off:** Confirm approval of this UI/UX specification (or note refinements) before locking Milestone 4 UI task briefs.
