import type { LocalEmbeddingBackend } from '@orot/rag';

// Return a fresh set of spies for each candidate window.
export function vectorReuseBackend(): LocalEmbeddingBackend {
  return {
    prepare: jest.fn(async (_id, progress) => progress(1, 1)),
    embedBatch: jest.fn(async texts =>
      texts.map(() =>
        Array.from({ length: 384 }, (_, index) => (index ? 0 : 1)),
      ),
    ),
    cancel: jest.fn(),
  };
}
