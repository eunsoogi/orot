import type {
  EuropePmcAdapterPublication,
  EvidenceReference,
} from '@orot/agent-runtime';

export const publication: EuropePmcAdapterPublication = {
  provider: 'Europe PMC',
  recordId: '12345',
  source: 'MED',
  title: 'Synthetic public literature fixture',
  authors: 'Fixture Author',
  journal: 'Synthetic Journal',
  publicationDate: '2025-02-10',
  updatedDate: '2025-03-15',
  abstract: 'Synthetic test fixture, with no records or clinical claims.',
  originalUrl: 'https://europepmc.org/article/MED/12345',
  retrievedAt: '2026-10-08T00:00:00.000Z',
};
export const reference: EvidenceReference = {
  sourceKind: 'external_medical',
  sourceId: 'europe-pmc',
  sourceRevision: 'retrieved:2026-10-08T00:00:00.000Z',
  evidenceId: 'MED:12345',
  evidenceRevision: 'updated:2025-03-15',
  locator: {
    provider: 'Europe PMC',
    title: publication.title,
    source: 'MED',
    recordId: '12345',
    originalUrl: publication.originalUrl,
    publicationDate: '2025-02-10',
    updatedDate: '2025-03-15',
    retrievedAt: '2026-10-08T00:00:00.000Z',
    revisionBasis: 'provider_updated_date',
  },
  effectiveTime: '2025-02-10',
  reviewState: 'unknown',
};
