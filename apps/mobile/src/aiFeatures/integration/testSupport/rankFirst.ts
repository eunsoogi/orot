import type { EvidenceChunk } from '@orot/rag';
import type { AiFeatureLocalData } from '../localData';

/** Rank the records with these words first, so that a turn finds them. */
export const rankFirst = (rag: AiFeatureLocalData['rag'], words: string) => {
  const place = ({ text }: EvidenceChunk) => (text.includes(words) ? 0 : 1);
  jest
    .mocked(rag.search)
    .mockImplementation(
      async (_query, chunks) =>
        [...chunks]
          .sort((a, b) => place(a) - place(b))
          .map(chunk => ({ chunk, score: 1 })) as never,
    );
};
