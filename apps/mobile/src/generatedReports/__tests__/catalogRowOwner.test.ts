import {
  bindCatalogRowOwner,
  carryCatalogRowOwner,
  catalogRowOwner,
} from '../catalogRowOwner';
import type { GeneratedReportRow } from '../types';

const row = {
  key: 'summary:synthetic-row',
  id: 'synthetic-row',
  origin: 'summary',
  kind: 'health_summary',
  createdAt: '2026-10-05T00:00:00Z',
  unavailable: false,
} as GeneratedReportRow;

test('a selection that copies a listed row keeps its database owner', () => {
  let current = true;
  bindCatalogRowOwner(row, () => current);
  const { key, id, origin, kind, createdAt, unavailable } = row;
  const copy = carryCatalogRowOwner(row, {
    key,
    id,
    origin,
    kind,
    createdAt,
    unavailable,
  });
  expect(catalogRowOwner(copy)?.()).toBe(true);
  current = false;
  expect(catalogRowOwner(copy)?.()).toBe(false);
});

test('a row that was not listed by an owned reader has no owner', () => {
  const { key, id, origin, kind, createdAt, unavailable } = row;
  const unbound = { key, id, origin, kind, createdAt, unavailable };
  expect(
    catalogRowOwner(carryCatalogRowOwner(unbound, { ...unbound })),
  ).toBeUndefined();
});

test('a citation selection copied by the source route keeps the report owner', () => {
  let current = true;
  const selection = {
    target: {
      turnId: 'r',
      createdAt: '2026-10-05T00:00:00Z',
      standaloneSummaryRevision: 'v1',
    },
    ordinal: 0,
  };
  bindCatalogRowOwner(selection, () => current);
  const copied = carryCatalogRowOwner(selection, { ...selection });
  current = false;
  expect(catalogRowOwner(copied)?.()).toBe(false);
});
