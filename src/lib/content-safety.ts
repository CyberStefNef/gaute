export const SHARED_CONTENT_ERROR = 'Please remove offensive or abusive language before sharing.';

// Deliberately bounded to whole words/phrases, not substrings in ordinary names.
// This is a first-line filter; reports and operator moderation cover context,
// new spellings and abuse that cannot be identified from a word list.
const objectionable =
  /(?:^|[^\p{L}\p{N}])(?:fuck(?:ing|er|ers|ed)?|motherfuck\w*|shit|cunt|n[i1]gg(?:er|ers|a|as)|fagg?ot(?:s)?|kike(?:s)?|heil\s+hitler|kill\s+(?:yourself|all\s+\w+)|rape\s+(?:you|her|him)|knull(?:e|a|er|ing)?|fitte|kuk|hora|horunge)(?=$|[^\p{L}\p{N}])/iu;

export function safeSharedText(value: string) {
  const normalized = value.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');
  return !objectionable.test(normalized);
}

export function visibleSharedText(value: string, fallback = 'Content removed') {
  return safeSharedText(value) ? value : fallback;
}
