import type { StoredMeal } from '@orot/storage';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { sameExampleReference, type MealMenuExample } from './mealMenuExamples';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';

async function boundedExample(
  get: (active: () => boolean) => Promise<MealMenuExample | undefined>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  try {
    return await Promise.race([
      get(() => active).catch(() => undefined),
      new Promise<undefined>(resolve => {
        timer = setTimeout(resolve, 3000);
      }),
    ]);
  } finally {
    active = false;
    clearTimeout(timer);
  }
}

/** The current provider's reply is unchanged. Private history can only refine
 * a plausible single catalog name or support an explicit "없음"; the current
 * catalog supplies nutrients, never a historical meal's portions or snapshots. */
export async function completeMealMenuReply(
  input: MealMenuRecognitionInput,
  meal: StoredMeal,
  text: string,
  current: () => boolean,
  now: () => string,
) {
  const { resolveCatalog } = input;
  const parsed = parseMealMenuRecognitionReply(text);
  const names = parsed.status === 'names' ? parsed.names : [];
  const hints = parsed.status === 'names' ? parsed.catalogHints : undefined;
  const catalog = names.length
    ? await resolveCatalog?.(names, current, hints).catch(() => undefined)
    : undefined;
  const hint = names.length === 1 ? hints?.[names[0]!] : undefined;
  const visibleProduct =
    typeof hint === 'string' && hint.includes(productLabelHintSeparator);
  const complete = input.store.complete.bind(input.store, meal.meal.id);
  const fallback = names.length ? { names, catalog } : undefined;
  if (
    current() &&
    resolveCatalog &&
    input.store.example &&
    !visibleProduct &&
    (names.length === 1 ||
      (parsed.status === 'not_found' && text.trim() === '없음'))
  ) {
    const example = input.store.example.bind(input.store);
    const evidence = await boundedExample(active =>
      example(meal, () => active() && current(), resolveCatalog),
    );
    if (evidence && current()) {
      const query = names[0] ?? evidence.name;
      const candidate = (
        await resolveCatalog([query], current, hints, evidence.reference).catch(
          () => undefined,
        )
      )?.get(menuNameKey(query));
      if (
        candidate &&
        sameExampleReference(candidate.foodRef, evidence.reference) &&
        current()
      ) {
        const learnedCatalog = new Map([
          [menuNameKey(candidate.name), candidate],
        ]);
        const fill = await complete([candidate.name], now(), {
          evidence,
          fallback,
          catalog: learnedCatalog,
          current,
        });
        return { status: 'not_found' as const, fill };
      }
    }
  }
  const fill =
    fallback && current()
      ? await complete(fallback.names, now(), { catalog, current })
      : null;
  return { status: parsed.status, fill };
}
