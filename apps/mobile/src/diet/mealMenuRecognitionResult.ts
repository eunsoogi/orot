import type { StoredMeal } from '@orot/storage';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import { sameExampleReference } from './mealMenuExamples';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';

async function boundedLocalEvidence<T>(
  get: (active: () => boolean) => Promise<T | undefined>,
  timeoutMs: number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  try {
    return await Promise.race([
      get(() => active).catch(() => undefined),
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    active = false;
    clearTimeout(timer);
  }
}

/** Resolve recognized food names through the shared local Food Search All path.
 * History may supply a canonical name only when no real catalog match exists;
 * personal foods are checked in the write transaction before persisting. */
export async function completeMealMenuReply(
  input: MealMenuRecognitionInput,
  meal: StoredMeal,
  text: string,
  current: () => boolean,
  now: () => string,
  sent: {
    readonly ids: readonly string[];
    readonly startedAt: string;
    /** False while more photos of the meal follow, so its state stays running. */
    readonly last: boolean;
  },
) {
  const { resolveCatalog } = input;
  const parsed = parseMealMenuRecognitionReply(text);
  const names = parsed.status === 'names' ? parsed.names : [];
  const catalog =
    resolveCatalog && names.length && current()
      ? await resolveCatalog(names, current, { signal: input.signal }).catch(
          () => undefined,
        )
      : undefined;
  const complete = input.store.complete.bind(input.store, meal.meal.id);
  const authority = {
    current,
    includePersonal: Boolean(resolveCatalog),
    more: !sent.last,
    source: {
      startedAt: sent.startedAt,
      photos: meal.photos.filter(photo => sent.ids.includes(photo.id)),
    },
  };
  const fallback = names.length ? { names, catalog } : undefined;
  const hasCatalogMatch =
    names.length === 1 && Boolean(catalog?.has(menuNameKey(names[0]!)));
  if (
    current() &&
    resolveCatalog &&
    input.store.example &&
    !hasCatalogMatch &&
    (names.length === 1 ||
      (parsed.status === 'not_found' && text.trim() === '없음'))
  ) {
    const example = input.store.example.bind(input.store);
    const evidence = await boundedLocalEvidence(
      active => example(meal, () => active() && current(), resolveCatalog),
      3000,
    );
    if (evidence && current()) {
      const candidate = (
        await resolveCatalog([evidence.name], current, {
          mode: 'canonical-only',
          signal: input.signal,
        }).catch(() => undefined)
      )?.get(menuNameKey(evidence.name));
      if (
        candidate?.name === evidence.name &&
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
          ...authority,
        });
        return { status: 'not_found' as const, fill };
      }
    }
  }
  const fill =
    fallback && current()
      ? await complete(fallback.names, now(), { catalog, ...authority })
      : null;
  return { status: parsed.status, fill };
}
