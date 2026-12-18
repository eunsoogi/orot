import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import {
  comparePrintedFoodClasses,
  printedFoodClass,
} from './mealMenuCatalogPrintedClass';
import {
  exactPrintedIdentities,
  matchesExactPrintedLabel,
  printedFoodIdentity,
  printedLabelKey,
  printedLabelWords,
  printedManufacturerTitleKeys,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

function namedPackageLabel(label: string, food: NutritionReferenceFood) {
  const makers = printedManufacturerTitleKeys(food.manufacturer);
  const shown = printedLabelKey(label);
  if (
    makers.some(maker => shown.length > maker.length && shown.startsWith(maker))
  )
    return true;
  // A canonical retail title can shorten the registered company name.
  // This identifies a package *title*, never a producer alias or an SKU.
  const words = printedLabelWords(food.name);
  const retail = printedLabelKey(words[0] ?? '');
  return (
    words.length > 1 &&
    retail.length >= 3 &&
    makers.some(maker => maker.startsWith(retail)) &&
    shown.startsWith(retail)
  );
}

type PackageCorrection =
  | {
      readonly name: string;
      readonly sku?: NutritionReferenceFood;
    }
  | 'withhold'
  | 'matching'
  | undefined;

/** A single branded package assertion may be corrected only by one complete,
 * producer-qualified official product from its one admitted image. Never infer
 * which photo or package an item refers to when several could account for it. */
export async function verifySinglePhotoPackage(
  recognized: string,
  hint: string | undefined,
  admitted: readonly string[],
  groups: readonly MealPhotoPackageLabelGroup[],
  search: SearchPrintedProduct,
  current: () => boolean,
  canReplace: boolean,
): Promise<PackageCorrection> {
  if (!current() || !admitted.length || (!canReplace && admitted.length !== 1))
    return;
  const uncertain = canReplace ? 'withhold' : undefined;
  const parts = hint?.split(productLabelHintSeparator);
  const request = parts?.at(0) ?? recognized;
  const declaredProducer = parts?.at(1);
  const title =
    declaredProducer &&
    !printedLabelKey(request).startsWith(printedLabelKey(declaredProducer))
      ? declaredProducer + ' ' + request
      : request;
  const shown = printedLabelKey(title);
  const asserted = await exactPrintedIdentities(
    title,
    search,
    current,
    2,
    declaredProducer,
  );
  if (!current()) return;
  if (!asserted) return uncertain;
  const assertedProducts = [...asserted.matches.values()];
  // Generic meal detections and cases without a concrete package assertion
  // do not authorize replacing a food with some other package in the image.
  if (!assertedProducts.some(food => namedPackageLabel(title, food))) return;
  if (!asserted.complete) return uncertain;

  if (
    groups.length !== admitted.length ||
    groups.some(
      (group, index) => !group.complete || group.photoId !== admitted[index],
    )
  )
    return uncertain;
  const assertedIds = new Set(assertedProducts.map(printedFoodIdentity));
  const found = new Map<string, NutritionReferenceFood>();
  const labels = new Map<string, string>();
  for (const group of groups)
    for (const label of group.lines) labels.set(printedLabelKey(label), label);
  // The current route already knows how to retain a confirmed original and
  // decline same-form rivals. Never substitute another item in that situation.
  if (labels.has(shown)) return canReplace ? 'matching' : undefined;
  for (const label of labels.values()) {
    const visible = await exactPrintedIdentities(label, search, current);
    if (!current()) return;
    if (!visible || !visible.complete) return uncertain;
    for (const [identity, food] of visible.matches) found.set(identity, food);
  }
  if ([...assertedIds].some(id => found.has(id))) return;
  if (admitted.length !== 1 || !found.size) return uncertain;

  const products = [...found.values()];
  // Qualification must be from the very line whose full title proves this
  // candidate set, rather than a separated maker line or another package.
  const qualified = products.some(food =>
    [...labels.values()].some(
      label =>
        matchesExactPrintedLabel(food, printedLabelKey(label)) &&
        namedPackageLabel(label, food),
    ),
  );
  if (!qualified) return uncertain;
  const assertedClasses = assertedProducts.map(printedFoodClass);
  if (
    products.some(food =>
      assertedClasses.some(
        claim =>
          comparePrintedFoodClasses(claim, printedFoodClass(food)) !==
          'unrelated',
      ),
    )
  )
    return uncertain;
  // Different confirmed products can disprove an unsupported link without
  // being uniquely attributable to an individual detected item.
  if (!canReplace) return 'withhold';
  const productNames = new Set(
    products.map(food => printedLabelKey(food.name)),
  );
  if (productNames.size !== 1) return 'withhold';
  // Official sources can contain several sizes or source records with
  // exactly the same visible title. Correct the title, not made-up nutrition.
  return {
    name: products.map(food => food.name).sort()[0]!,
    sku: products.length === 1 ? products[0] : undefined,
  };
}
