/** Search aliases only. Manufacturer names are verified in the MFDS K-FIND
 * item entries; these aliases never add, merge, or relabel food products. */
const brands = [
  { manufacturer: '스타벅스', aliases: ['스타벅스', 'starbucks'] },
  { manufacturer: '메가mgc커피', aliases: ['메가mgc커피', '메가커피'] },
  { manufacturer: '컴포즈커피', aliases: ['컴포즈커피', '컴포즈'] },
  { manufacturer: '더벤티', aliases: ['더벤티', 'theventi'] },
  {
    manufacturer: '매머드익스프레스',
    aliases: ['매머드익스프레스'],
  },
] as const;

/** Use the already verified aliases for a mistyped or reordered manual café query. */
export function manualCafeManufacturer(terms: readonly string[]) {
  for (const [index, token] of terms.entries()) {
    for (const { manufacturer, aliases } of brands) {
      if (!aliases.some(alias => alias === token)) continue;
      // Compare whole input tokens. An alias must not absorb a longer producer.
      const product = terms.filter((_, i) => i !== index).join('');
      if (product) return { manufacturer, product };
    }
  }
  return undefined;
}

const names = ['아메리카노', '카페아메리카노', 'americano', 'cafeamericano'];
const iced = ['아이스', 'iced', 'ice'].flatMap(temperature =>
  names.flatMap(name => [`${temperature}${name}`, `${name}${temperature}`]),
);

/** Recover only a unique one-component typo in the existing iced aliases.
 * The same literal manufacturer still has to be verified on the catalog row. */
export function correctedManualIcedCafeQuery(
  selection: Readonly<{ manufacturer: string; product: string }>,
  spellingDistance: (left: string, right: string) => number,
) {
  const possible = iced.filter(
    alias =>
      alias.length === selection.product.length &&
      spellingDistance(selection.product, alias) === 1,
  );
  return possible.length === 1
    ? selection.manufacturer + possible[0]
    : undefined;
}

/** Only recognized complete expressions opt in to expanded ranking.
 * Unknown brands and unrelated dishes use the unchanged general search. */
export function americanoReferenceSearch(query: string) {
  for (const { manufacturer, aliases } of brands) {
    for (const alias of aliases) {
      const drink = query.startsWith(alias)
        ? query.slice(alias.length)
        : query.endsWith(alias)
          ? query.slice(0, -alias.length)
          : undefined;
      if (
        drink !== undefined &&
        (names.includes(drink) || iced.includes(drink))
      )
        return {
          manufacturer,
          cold: iced.includes(drink),
          literalLabel: false,
        };
    }
  }
  if (iced.includes(query))
    return { manufacturer: null, cold: true, literalLabel: false };
  // Another café's literal name can match its own source label without adding
  // a brand alias or guessing that two businesses are the same.
  for (const drink of [...iced].sort(
    (left, right) => right.length - left.length,
  )) {
    const manufacturer = query.startsWith(drink)
      ? query.slice(drink.length)
      : query.endsWith(drink)
        ? query.slice(0, -drink.length)
        : undefined;
    if (manufacturer) return { manufacturer, cold: true, literalLabel: true };
  }
  return null;
}

export const exactIcedAmericanoNames = iced.flatMap(name => [
  name,
  `커피${name}`,
]);

/** One verified K-FIND item per explicitly requested café, not a replacement
 * for all sizes or an assertion that their nutrients are interchangeable. */
export const preferredIcedAmericanoRows = [
  ['D220-748080000-0047', '메가mgc커피'],
  ['D220-748080000-0002', '컴포즈커피'],
  ['D220-748000000-0448', '스타벅스'],
] as const;
