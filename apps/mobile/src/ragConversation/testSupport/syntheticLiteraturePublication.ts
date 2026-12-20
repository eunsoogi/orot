import type { ExternalMedicalPublication } from '../../externalMedicalEvidence/europePmc';

/** A complete bibliographic lookup hit, without an abstract or any person-derived data. */
export const syntheticBibliography: ExternalMedicalPublication = {
  provider: 'Europe PMC',
  recordId: '101',
  source: 'MED',
  title: 'Synthetic bibliographic hit',
  authors: null,
  journal: null,
  publicationDate: '2026-09-01',
  updatedDate: null,
  abstract: null,
  originalUrl: 'https://europepmc.org/article/MED/101',
  retrievedAt: '2026-10-05T00:00:00Z',
};

export const syntheticAbstract = {
  ...syntheticBibliography,
  recordId: '102',
  originalUrl: 'https://europepmc.org/article/MED/102',
  abstract: 'Second synthetic available abstract.',
};
