import { foodSearchName } from './foodSearchName.ts';

/** Apply producer evidence before calculating bounded candidate tiers. The
 * processed dataset uses the same normalized label index as Food Search. */
export function packagedManufacturerScope(
  manufacturer: string | undefined,
  processedKind: number,
) {
  if (manufacturer === undefined) return;
  const maker = foodSearchName(manufacturer)
    .replace(/^(?:주식회사|유한회사)/u, '')
    .replace(/(?:주식회사|유한회사)$/u, '');
  if (maker.length < 2 || maker.length > 60) return;
  return {
    sql: ' AND f.kind = ? AND f.manufacturer_id IN (SELECT id FROM label WHERE search_text IN (?, ?, ?, ?, ?))',
    parameters: [
      processedKind,
      maker,
      '주식회사' + maker,
      '유한회사' + maker,
      maker + '주식회사',
      maker + '유한회사',
    ],
  };
}
