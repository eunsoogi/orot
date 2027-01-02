import { deviceLocalDateKey as localDateKey } from '@orot/domain';
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { MealMenuRecognitionGate } from './mealMenuRecognitionGate';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { MealPhotoImportFailure } from './mealPhotoNative';
import type { MealDraft } from './mealRegistration';
import { subscribeChangedRecords } from '../storage/conversationChangeEvents';
import type { DietRepository } from './dietRepository';
import type { ConversationPhotoFailure } from '../aiFeatures/integration/conversationModelPhotoInput';

/**
 * Screen state shared by the 식단 home and its nested screens. Navigation routes carry no
 * parameters, so the opener stores the chosen date, meal, or review drafts here first.
 */
/** Photos with no classification judgment, not failed original downloads. */
export interface DayReviewIncomplete {
  readonly count: number;
  readonly reason?: ConversationPhotoFailure;
}

export interface DietReview {
  readonly drafts: readonly MealDraft[];
  /** Photos left out because they were already registered. */
  readonly registered: number;
  readonly failures: readonly MealPhotoImportFailure[];
  /** Places of the failed photos in the album selection, when several were chosen. */
  readonly failedPositions?: readonly number[];
  /** Belongs to the original classification run through review opening/retry. */
  readonly incompleteClassification?: DayReviewIncomplete;
  readonly albumRetry?: AlbumRetrySelection;
}

/** What the menu analysis screen works on; the opener stores it before pushing the route. */
export interface DietMenuAnalysisRequest {
  /** Saved meals in order. */
  readonly mealIds: readonly string[];
  readonly trigger: 'registration' | 'manual';
  readonly gate: Extract<MealMenuRecognitionGate, { status: 'ready' }>;
  /**
   * Where the screen returns: `detail` (one meal, the detail is underneath) or `saved`
   * (several meals: the saved alert, then the 식단 list).
   */
  readonly next: 'detail' | 'saved';
  /** A deferred stamp notice the 식단 home shows once it is back on top. */
  readonly homeNotice?: string | null;
}

/** A one-time result for the meal detail after a single meal was analyzed. */
export interface DietMenuResult {
  readonly mealId: string;
  readonly trigger: 'registration' | 'manual';
  readonly added: number;
  readonly overflow: number;
  readonly photoCount: number;
  /** Photos the names come from; fewer than all after a stop on the way. */
  readonly usedCount: number;
}

export interface DietSessionState {
  /** Local day `YYYY-MM-DD` shown on the home screen. */
  readonly date: string;
  readonly openMealId: string | null;
  /** Rendering hint from the chosen list; never an authorization or a persisted meal field. */
  readonly openMealGrid?: {
    readonly mealId: string;
    readonly count: number;
  } | null;
  readonly review: DietReview | null;
  /** A one-time accessibility announcement for an acknowledged deletion. */
  readonly deletionNotice: {
    readonly date: string;
    readonly selectionEnded: boolean;
  } | null;
  /** A notice for the meal detail that opens next, such as photos left out of the save. */
  readonly mealNotice: string | null;
  readonly mealAlbumRetry?: {
    readonly mealId: string;
    readonly selection: AlbumRetrySelection;
  } | null;
  /** A one-time notice for the home when it comes back, such as stamping put off. */
  readonly homeNotice: string | null;
  /** The menu analysis the next `diet-menu-analysis` screen runs. */
  readonly analysis: DietMenuAnalysisRequest | null;
  /** Menus found for one meal, shown once on its detail. */
  readonly menuResult: DietMenuResult | null;
  /** Meals saved together whose photos were only partly used; each detail shows it once. */
  readonly savedMenuResults: readonly DietMenuResult[];
  /** Increases after every write so visible screens reload. */
  readonly revision: number;
  /** An explicit Overview CTA, consumed before opening the existing photo source picker. */
  readonly pendingOverviewAdd: boolean;
}

/** The one-time result the detail of `mealId` shows. */
export function menuResultFor(state: DietSessionState, mealId: string | null) {
  return state.menuResult?.mealId === mealId
    ? state.menuResult
    : (state.savedMenuResults.find(result => result.mealId === mealId) ?? null);
}

export interface DietSession {
  getState(): DietSessionState;
  subscribe(listener: () => void): () => void;
  update(change: Partial<Omit<DietSessionState, 'revision'>>): void;
  /** Marks stored data as changed; screens reload on the next render. */
  changed(change?: Partial<Omit<DietSessionState, 'revision'>>): void;
}

export { localDateKey };

export function createDietSession(today: string = localDateKey()): DietSession {
  let state: DietSessionState = {
    date: today,
    openMealId: null,
    openMealGrid: null,
    review: null,
    deletionNotice: null,
    mealNotice: null,
    homeNotice: null,
    analysis: null,
    menuResult: null,
    savedMenuResults: [],
    revision: 0,
    pendingOverviewAdd: false,
  };
  const listeners = new Set<() => void>();
  const emit = (next: DietSessionState) => {
    state = next.date === state.date ? next : { ...next, deletionNotice: null };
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
// A conversation can change or remove a meal while a diet screen is open.
subscribeChangedRecords(kind => {
  if (kind === 'meal') defaultSession.changed();
});

/** The person or a conversation changed a stored meal. Choosing another day or
 * meal is not such a change. */
export function subscribeMealChanges(listener: () => void) {
  let { revision } = defaultSession.getState();
  return defaultSession.subscribe(() => {
    const now = defaultSession.getState().revision;
    if (now === revision) return;
    revision = now;
    listener();
  });
}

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
