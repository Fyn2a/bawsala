// Mockup content. Bibliographic fields are real (PubMed / bioRxiv). Summaries are hand-written
// from the abstracts; KSA relevance scores and reasons are illustrative, not pipeline output.
window.PAPERS = [
  {
    id: "one-pot", short: "One-pot CRISPR", ed: "2026-12-21",
    title: "One-pot CRISPR diagnostics: comparative analysis and clinical translation readiness",
    journal: "Nature Protocols", date: "1 Dec 2026", author: "Ali", source: "PubMed",
    doi: "10.1038/s41596-026-01456-5", status: "peer_reviewed", approach: "wet_lab",
    pillars: ["genomics"], ksa: ["KAUST", "KFSH&RC"], score: 5,
    found: "Moving single-tube CRISPR tests out of the lab depends on more than sensitivity: sample preparation, multiplexing, reagent stability and manufacturability remain limits. The review compares clinically oriented platforms by reaction design and technology readiness.",
    why: "Gives teams a practical basis for choosing and improving a one-pot platform for clinical, point-of-care or at-home testing.",
    reason: "Led from KAUST with a KFSH&RC co-author, and aimed at the gap between a working assay and a deployable test.",
    methods: ["CRISPR detection", "Nucleic acid amplification", "Technology readiness review"], tools: [], code: null
  },
  {
    id: "halophyte", short: "Halophyte microbiome", ed: "2026-12-21",
    title: "Halophyte-derived rhizosphere microbiome transplantation improves physiological homeostasis and salt tolerance in alfalfa",
    journal: "Microbiological Research", date: "Feb 2027 issue", author: "Hu", source: "PubMed",
    doi: "10.1016/j.micres.2026.128801", status: "peer_reviewed", approach: "wet_lab",
    pillars: ["desert_agbio", "genomics"], ksa: ["KSU"], score: 5,
    found: "Moving root-zone microbes from the salt-tolerant plant *Suaeda salsa* to alfalfa increased height, leaf area and biomass at 300\u00a0mM salt. Shoot sodium fell, but gas exchange did not recover significantly, and a direct microbial cause was not established.",
    why: "Whole-community transfer may offer a route to salt tolerance without editing the crop itself.",
    reason: "Alfalfa is a major fodder crop in the Kingdom, and salinity is a direct limit on growing it. Includes a KSU co-author.",
    methods: ["Microbiome transplantation", "Metagenomic profiling", "Salt-stress trial"], tools: [], code: null
  },
  {
    id: "date-palm", short: "Date palm genes", ed: "2026-12-21",
    title: "Machine Learning-Based Prediction of Abiotic Stress-Responsive Genes in Date Palm (*Phoenix dactylifera* L.)",
    journal: "Plants", date: "18 Nov 2026", author: "Alotaibi", source: "PubMed",
    doi: "10.3390/plants15223617", status: "peer_reviewed", approach: "computational_ai",
    pillars: ["desert_agbio", "genomics"], ksa: [], score: 5,
    found: "Models rank date palm genes likely to respond to cold, heat, drought and salinity. Under leakage-aware validation, simple k-mer models dropped to 52\u201369% auROC, while ESM-2 embeddings held at 69\u201375%.",
    why: "Provides a shortlist for lab validation, and shows how much of the first accuracy figure came from similar training proteins.",
    reason: "Date palm is the Kingdom's signature crop, and the candidate genes could feed into local breeding work.",
    methods: ["Orthology annotation", "Nested cross-validation"], tools: ["ESM-2", "SVM-RFE"], code: null
  },
  {
    id: "stamps", short: "STAMPS", ed: "2026-12-21",
    title: "STAMPS: Signal-peptide Transformer for Augmenting Mammalian Protein Secretion",
    journal: "bioRxiv", date: "17 Dec 2026", author: "Gabrielli", source: "bioRxiv",
    doi: "10.1101/2025.11.20.689577", status: "preprint", approach: "hybrid",
    pillars: ["biomanufacturing"], ksa: [], score: 4,
    found: "A transformer tuned on about 6,000 mammalian signal peptides designs new ones that raise protein secretion. In an industrial CHO workflow, its designs gave about 2.3 times more VHH-Fc than the internal benchmark.",
    why: "Better signal peptides offer a practical way to tune secretion for bioproduction and cell engineering.",
    reason: "CHO yield affects the cost of local biologics production, and this approach fits existing cell line development.",
    methods: ["CHO and HEK293T expression", "Cell line development"], tools: ["Autoregressive transformer"], code: null
  },
  {
    id: "cnneopp", short: "CNNeoPP", ed: "2026-12-21",
    title: "CNNeoPP: a large language model-enhanced deep learning pipeline for personalized neoantigen prediction and liquid biopsy applications",
    journal: "Frontiers in Immunology", date: "2026", author: "Cai", source: "PubMed",
    doi: "10.3389/fimmu.2026.1722117", status: "peer_reviewed", approach: "hybrid",
    pillars: ["vaccines", "genomics"], ksa: [], score: 4,
    found: "CNNeoPP predicts which neoantigens can trigger an immune response, and outperformed existing tools in the authors' tests. Predictions were checked on the TESLA dataset and with ELISpot assays, and a pilot tested plasma cell-free DNA.",
    why: "Identifying immunogenic neoantigens accurately is still a central obstacle to personalised cancer immunotherapy.",
    reason: "The code is public, so a hospital genomics group could test it on local HLA types before starting a wet-lab programme.",
    methods: ["ELISpot", "Cell-free DNA sequencing"], tools: ["CNNeo", "LLM embeddings"], code: "https://github.com/AaronChen007/neoantigen"
  },
  {
    id: "hev", short: "HEV mRNA vaccine", ed: "2026-12-21",
    title: "Immunoinformatics-based design of a multi-epitope mRNA vaccine candidate targeting the major human-infecting hepatitis E virus genotypes 1\u20134",
    journal: "Frontiers in Bioinformatics", date: "23 Sep 2026", author: "Khonza", source: "PubMed",
    doi: "10.3389/fbinf.2026.1922523", status: "peer_reviewed", approach: "computational_ai",
    pillars: ["vaccines"], ksa: ["KAIMRC"], score: 4,
    found: "Seven conserved epitopes were combined into one mRNA construct intended to cover hepatitis E genotypes 1 to 4. Simulations predict a stable structure and an immune response. The candidate has not yet been validated in the laboratory.",
    why: "No mRNA vaccine against hepatitis E is approved, and the one licensed vaccine is available in only two countries.",
    reason: "KAIMRC researchers are co-authors, which could give the candidate a local path to laboratory validation.",
    methods: ["Epitope screening", "Molecular docking"], tools: ["VaxiJen", "100 ns MD simulation"], code: null
  },
  {
    id: "icecap", short: "ICECAP", ed: "2026-12-21",
    title: "ICECAP: A capture-based CRISPR diagnostic platform that decouples target recognition from nuclease activity",
    journal: "bioRxiv", date: "16 Dec 2026", author: "Smith", source: "bioRxiv",
    doi: "10.64898/2026.12.14.773928", status: "preprint", approach: "wet_lab",
    pillars: ["genomics"], ksa: [], score: 4,
    found: "Mismatched guide RNAs let Cas13 hold its target without cutting it, so pathogens can be captured directly. Across 25 targets, most assays detected as few as 1,000 copies per reaction, and selected assays detected ten.",
    why: "Separating capture from cutting opens a different design route for multiplexed molecular tests.",
    reason: "A panel covering viruses, fungi and resistance genes suits the screening needs of mass gatherings such as Hajj.",
    methods: ["Cas13 capture", "Guide RNA design", "ROC analysis"], tools: [], code: null
  },
  {
    id: "duosparse", short: "DuoSparse", ed: "2026-12-21",
    title: "DuoSparse: Dual-agent-guided Sparse Multi-objective Optimization for Microbial Cell Factory Design",
    journal: "bioRxiv", date: "11 Dec 2026", author: "Liao", source: "bioRxiv",
    doi: "10.64898/2026.12.09.772503", status: "preprint", approach: "computational_ai",
    pillars: ["biomanufacturing"], ksa: [], score: 3,
    found: "Two language-model agents rank genes from the literature, then an evolutionary search proposes microbial strain designs. For 2-phenylethanol in yeast, designs needed 69.4% fewer edited genes on average than the NSGA-II baseline.",
    why: "Fewer edits mean fewer strains to build and test. The results are model predictions, not fermentation data.",
    reason: "Useful to groups building microbial production strains, though the designs still need laboratory proof.",
    methods: ["Enzyme-constrained metabolic models"], tools: ["LLM agents", "Evolutionary search"], code: null
  },
  {
    id: "openpetase", short: "OpenPETase", ed: "2026-12-20",
    title: "Family-Specific Protein Language Model Fine-Tuning Enables the Generation of Functional PET-Degrading Enzymes",
    journal: "bioRxiv", date: "17 Dec 2026", author: "Kolcak", source: "bioRxiv",
    doi: "10.64898/2026.12.01.769756", status: "preprint", approach: "hybrid",
    pillars: ["biomanufacturing"], ksa: [], score: 4,
    found: "A protein language model tuned on 47,387 PETase-family sequences generated a new enzyme that breaks down PET plastic. Its activity was comparable to the natural IsPETase but below established engineered versions.",
    why: "Shows that family-specific tuning can produce working enzymes outside known natural sequences.",
    reason: "An openly available enzyme that local industrial biotechnology teams could use as an engineering starting point.",
    methods: ["Enzyme activity assay", "Profile HMM search"], tools: ["ProGen2-small"], code: null
  },
  {
    id: "mocdt", short: "MOCDT", ed: "2026-12-20",
    title: "MOCDT: multi-cancer detection and tissue-of-origin classification via cfDNA multi-modal integration",
    journal: "Bioinformatics", date: "1 Jul 2026", author: "Kim", source: "PubMed",
    doi: "10.1093/bioinformatics/btag274", status: "peer_reviewed", approach: "computational_ai",
    pillars: ["genomics"], ksa: [], score: 3,
    found: "A two-stage model detects cancer from blood cell-free DNA, then predicts its tissue of origin across eight cancer types. It reached 96.2% sensitivity at 95.7% specificity, and 75.2% top-1 accuracy for origin.",
    why: "One blood test that points to a tissue could support earlier, better-targeted follow-up.",
    reason: "Code and data are public, but the model would need testing on a Saudi cohort.",
    methods: ["Cell-free DNA multi-omics"], tools: ["Graph convolutional network", "Autoencoder"], code: "https://github.com/Ewha-AI/MOCDT"
  }
];
