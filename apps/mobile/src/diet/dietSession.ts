import { createContext, useContext, useSyncExternalStore } from 'react';
import type { MealPhotoImportFailure } from './mealPhotoNative';
import type { MealDraft } from './mealRegistration';
import type { DietRepository } from './dietRepository';

/**
 * Screen state shared by the 식단 home and its nested screens. Navigation routes carry no
 * parameters, so the opener stores the chosen date, meal, or review drafts here first.
 */
export interface DietReview {
  readonly drafts: readonly MealDraft[];
  /** Photos left out because they were already registered. */
  readonly registered: number;
  readonly failures: readonly MealPhotoImportFailure[];
}

export interface DietSessionState {
  /** Local day `YYYY-MM-DD` shown on the home screen. */
  readonly date: string;
  readonly openMealId: string | null;
  readonly review: DietReview | null;
  /** A deleted meal whose deletion can still be undone from the home screen. */
  readonly pendingUndoMealId: string | null;
  /** A notice for the meal detail that opens next, such as photos left out of the save. */
  readonly mealNotice: string | null;
  /** A one-time notice for the home when it comes back, such as stamping put off. */
  readonly homeNotice: string | null;
  /** Increases after every write so visible screens reload. */
  readonly revision: number;
  /** An explicit Overview CTA, consumed before opening the existing photo source picker. */
  readonly pendingOverviewAdd: boolean;
}

export interface DietSession {
  getState(): DietSessionState;
  subscribe(listener: () => void): () => void;
  update(change: Partial<Omit<DietSessionState, 'revision'>>): void;
  /** Marks stored data as changed; screens reload on the next render. */
  changed(change?: Partial<Omit<DietSessionState, 'revision'>>): void;
}

export function localDateKey(at: Date = new Date()): string {
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `${at.getFullYear()}-${month}-${day}`;
}

export function createDietSession(today: string = localDateKey()): DietSession {
  let state: DietSessionState = {
    date: today,
    openMealId: null,
    review: null,
    pendingUndoMealId: null,
    mealNotice: null,
    homeNotice: null,
    revision: 0,
    pendingOverviewAdd: false,
  };
  const listeners = new Set<() => void>();
  const emit = (next: DietSessionState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update: change => emit({ ...state, ...change }),
    changed: change =>
      emit({ ...state, ...change, revision: state.revision + 1 }),
  };
}

const defaultSession = createDietSession();

export const DietSessionContext = createContext<DietSession>(defaultSession);

export function useDietSession(): [DietSessionState, DietSession] {
  const session = useContext(DietSessionContext);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return [state, session];
}

/** Opens the app's encrypted database lazily so tests can inject a repository instead. */
export const DietRepositoryContext = createContext<() => DietRepository>(() => {
  const { openLocalDietRepository } =
    require('./localDietRepository') as typeof import('./localDietRepository');
  return openLocalDietRepository();
});

export function useDietRepository(): DietRepository {
  return useContext(DietRepositoryContext)();
}
