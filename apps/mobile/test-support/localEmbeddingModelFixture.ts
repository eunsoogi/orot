// The exact previously shipped checkpoint, used only to seed synthetic migration fixtures.
export const legacyE5Model = {
  id: 'intfloat/multilingual-e5-small',
  revision: '614241f622f53c4eeff9890bdc4f31cfecc418b3',
  dimension: 384,
  modelSha256:
    'ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665',
  tokenizerSha256:
    'cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865',
};
export const unrelatedEmbeddingModel = {
  ...legacyE5Model,
  id: 'synthetic/unrelated',
};
export const legacyEmbeddingVector = Array.from({ length: 384 }, (_, i) =>
  i === 1 ? 1 : 0,
);
