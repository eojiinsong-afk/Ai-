import type { Domain, Vocabulary } from '../../vocab/vocabulary';

/** 단어장을 지시문에 넣을 글로: "공간·유형: 파사드, 외관, …" */
export function vocabBlock(vocab: Vocabulary, domain: Domain): string {
  return Object.entries(vocab.data.domains[domain] ?? {})
    .filter(([, words]) => words.length > 0)
    .map(([group, words]) => `- ${group}: ${words.join(', ')}`)
    .join('\n');
}
