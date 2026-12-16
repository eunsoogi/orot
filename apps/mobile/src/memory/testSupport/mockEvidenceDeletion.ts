jest.mock('../../storage/ragEmbeddingStorage', () => ({
  SqlCipherRagEmbeddingStorage: {
    forCallerTransaction: jest
      .fn()
      .mockResolvedValue({ deleteEvidence: jest.fn() }),
  },
}));
export {};
