import type { AnalysisResult, CuratedBrief } from "./processor";

const list = (items: readonly string[]): string => (items.length > 0 ? items.join(", ") : "none");

/** A brief as plain text, for checking quality by hand. */
export function formatBrief(brief: CuratedBrief): string {
  const { analysis } = brief;
  const { experimental_methods, ai_models_tools, stated_in_abstract } = analysis.methods_and_tools;
  return [
    "-".repeat(80),
    brief.title,
    `${brief.journalOrServer} | ${brief.sourceUrl}`,
    `Paper ID:     ${brief.paperId} (${brief.status})`,
    `Scores:       KSA relevance ${analysis.ksa_relevance_score}/5, significance ${brief.significanceScore}/5${brief.isKsaAuthored ? ", KSA author" : ""}`,
    `Pillars:      ${list(analysis.pillars)} | ${analysis.approach_type}`,
    `What found:   ${analysis.summary_what_found}`,
    `Why matters:  ${analysis.summary_why_matters}`,
    ...(stated_in_abstract
      ? [`Methods:      ${list(experimental_methods)}`, `AI tools:     ${list(ai_models_tools)}`]
      : ["Methods:      not stated in abstract"]),
    `KSA reason:   ${analysis.ksa_relevance_reason}`,
    `Code:         ${list(brief.codeUrls)}${brief.recoveredCodeUrls.length > 0 ? " (via Europe PMC)" : ""}`,
    ...(brief.fluffWarnings.length > 0 ? [`FLUFF:        ${list(brief.fluffWarnings)}`] : []),
  ].join("\n");
}

export function formatTotals(result: AnalysisResult): string {
  const recovered = result.briefs.flatMap((brief) => brief.recoveredCodeUrls);
  const fluffCount = result.briefs.filter((brief) => brief.fluffWarnings.length > 0).length;
  return [
    `analyzed ${result.analyzedCount} (briefs ${result.selectedCount}, rejected ${result.rejectedCount})`,
    `failed ${Object.keys(result.errors).length}`,
    `tokens in ${result.usage.inputTokens}, out ${result.usage.outputTokens}`,
    `Europe PMC code links ${list(recovered)}`,
    `fluff warnings ${fluffCount}`,
  ].join("; ");
}
