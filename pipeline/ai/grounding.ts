import type { PaperAnalysisOutput } from "./schemas";

/** Words that say nothing about which method is meant, so the text need not contain them. */
const GENERIC_WORDS: ReadonlySet<string> = new Set(
  "a an and analyses analysis approach assay assays based by for in method methods of on technique techniques the using with".split(" "),
);
/** Extra words allowed between the words of a name, as in "sequencing of whole exomes". */
const MAX_EXTRA_WORDS = 4;
const MIN_STEM_LENGTH = 5;
const MAX_ENDING_LENGTH = 2;

function toWords(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Equal, or the same word with another ending ("cytometry", "cytometric"). */
function isSameWord(a: string, b: string): boolean {
  if (a === b || a === `${b}s` || b === `${a}s`) {
    return true;
  }
  // A number is part of the name: AlphaFold3 is not AlphaFold2.
  if (/\p{N}/u.test(a + b)) {
    return false;
  }
  const stemLength = Math.max(MIN_STEM_LENGTH, Math.min(a.length, b.length) - MAX_ENDING_LENGTH);
  return a.length >= stemLength && b.length >= stemLength && a.slice(0, stemLength) === b.slice(0, stemLength);
}

/**
 * Whether the text names the method: all its specific words appear close together, in any order.
 * Spacing and hyphens may differ ("scRNAseq", "scRNA-seq").
 */
function isNamedIn(name: string, textWords: readonly string[]): boolean {
  const allWords = toWords(name);
  const nameWords = allWords.filter((word) => !GENERIC_WORDS.has(word));
  if (nameWords.length === 0) {
    return false;
  }
  const joined = allWords.join("");
  const windowSize = allWords.length + MAX_EXTRA_WORDS;
  return textWords.some((_, start) => {
    const window = textWords.slice(start, start + windowSize);
    const isWholeNameHere = window.some((_word, end) => window.slice(0, end + 1).join("") === joined);
    return (
      isWholeNameHere ||
      nameWords.every((nameWord) => window.some((textWord) => isSameWord(nameWord, textWord)))
    );
  });
}

/**
 * Removes methods and tools that the source text does not name, so that a guess by the model cannot
 * be published. A detail in brackets is removed on its own when only the detail is unsupported.
 */
export function dropUngroundedMethods(
  output: PaperAnalysisOutput,
  sourceText: string,
): { output: PaperAnalysisOutput; dropped: string[] } {
  const textWords = toWords(sourceText);
  const dropped: string[] = [];
  const keepGrounded = (names: readonly string[]): string[] =>
    names.flatMap((name) => {
      if (isNamedIn(name, textWords)) {
        return [name];
      }
      dropped.push(name);
      const withoutDetail = name.replace(/\s*\([^()]*\)/g, "").trim();
      return withoutDetail !== name && isNamedIn(withoutDetail, textWords) ? [withoutDetail] : [];
    });
  const { experimental_methods, ai_models_tools, stated_in_abstract } = output.methods_and_tools;
  return {
    output: {
      ...output,
      methods_and_tools: {
        experimental_methods: keepGrounded(experimental_methods),
        ai_models_tools: keepGrounded(ai_models_tools),
        stated_in_abstract,
      },
    },
    dropped,
  };
}
