import type {
  NavigationController,
  NavigationRoute,
} from '../../navigation/navigationController';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

type Saved = Extract<OverviewDailyReportState, { status: 'saved' }>;

function sameAdmittedRevision(previous: Saved, next?: Saved): next is Saved {
  return (
    next !== undefined &&
    next.value.context.identity.key === previous.value.context.identity.key &&
    next.value.runId === previous.value.runId &&
    next.value.revision === previous.value.revision &&
    next.presentationOwner?.() === true
  );
}

type Route<Name extends string> = NavigationRoute<Name>;
type Controller<Name extends string> = Pick<
  NavigationController<Name>,
  'getSnapshot' | 'subscribe'
>;

/** Carry one already-admitted publication across the shared shell, never a read
 * or an action callback from the covered dashboard. */
export function retainDailyReportPublication<Name extends string>({
  navigation,
  origin,
  detail,
  initial,
  published,
}: {
  navigation: Controller<Name>;
  origin: Route<Name>;
  detail: Route<Name>;
  initial: Saved;
  published: () => Saved | undefined;
}) {
  let held: Saved | undefined = initial;
  let historySource: Route<Name> | undefined;
  let history: Route<Name> | undefined;
  let citation: Route<Name> | undefined;
  let openingCitation = false;
  let actionEpoch = 0;
  let update: object | undefined;
  const listeners = new Set<() => void>();
  let stop = () => {};
  const retire = () => {
    if (!held) return;
    held = undefined;
    update = undefined;
    actionEpoch += 1;
    stop();
    for (const listener of listeners) listener();
    listeners.clear();
  };
  const retained = () => {
    const { routes, currentRoute } = navigation.getSnapshot();
    const index = routes.indexOf(origin);
    return (
      index >= 0 &&
      routes[index + 1] === detail &&
      (currentRoute === detail ||
        (routes.at(-2) === detail && currentRoute === history) ||
        (routes.at(-3) === detail &&
          routes.at(-2) === history &&
          currentRoute === historySource) ||
        (routes.at(-2) === detail && currentRoute === citation))
    );
  };
  const current = () => {
    const candidate = held;
    if (!candidate || openingCitation) return undefined;
    try {
      if (retained() && candidate.presentationOwner?.() === true) {
        const next = published();
        if (held === candidate && retained()) {
          if (next === candidate) return candidate;
          // A fresh read of the exact head must not blank a pending update.
          if (update)
            return sameAdmittedRevision(candidate, next)
              ? candidate
              : undefined;
        }
      }
    } catch {
      // An unavailable publication cannot authorize a detail view.
    }
    retire();
    return undefined;
  };
  const snapshot = navigation.getSnapshot();
  if (
    detail.name !== 'overview-daily-summary' ||
    snapshot.currentRoute !== detail ||
    snapshot.isTransitioning ||
    !current()
  )
    return undefined;
  stop = navigation.subscribe(() => {
    actionEpoch += 1;
    if (!openingCitation) {
      current();
      for (const listener of listeners) listener();
    }
  });
  if (!current()) {
    stop();
    return undefined;
  }
  return {
    current,
    retire,
    beginUpdate() {
      const previous = current();
      const captured = actionEpoch;
      if (
        !previous ||
        update ||
        navigation.getSnapshot().currentRoute !== detail
      )
        return undefined;
      const token = {};
      update = token;
      const live = () =>
        update === token &&
        held === previous &&
        captured === actionEpoch &&
        retained() &&
        navigation.getSnapshot().currentRoute === detail &&
        !navigation.getSnapshot().isTransitioning &&
        previous.presentationOwner?.() === true;
      return {
        previous,
        current: live,
        adopt(next: Saved) {
          if (
            !live() ||
            published() !== next ||
            next.presentationOwner?.() !== true
          )
            return false;
          held = next;
          update = undefined;
          actionEpoch += 1;
          for (const listener of listeners) listener();
          return true;
        },
        finish() {
          if (update !== token) return;
          let rebound = false;
          try {
            const next = live() ? published() : undefined;
            if (
              next !== previous &&
              sameAdmittedRevision(previous, next) &&
              live()
            ) {
              held = next;
              actionEpoch += 1;
              rebound = true;
            }
          } catch {
            // An unavailable publication still follows ordinary retirement.
          }
          update = undefined;
          current();
          if (rebound) for (const listener of listeners) listener();
        },
      };
    },
    // Register before the controller publishes its new route so subscribers
    // never temporarily interpret this exact composer cover as foreign.
    prepareHistory(route: Route<Name>) {
      if (
        route.name !== 'conversation-history' ||
        !current() ||
        navigation.getSnapshot().currentRoute !== detail ||
        navigation.getSnapshot().isTransitioning
      )
        return false;
      history = route;
      historySource = undefined;
      return true;
    },
    prepareHistorySource(parent: Route<Name>, child: Route<Name>) {
      const { currentRoute, isTransitioning } = navigation.getSnapshot();
      if (
        child.name !== 'source-detail' ||
        !history ||
        parent !== history ||
        currentRoute !== history ||
        isTransitioning ||
        !current()
      )
        return false;
      historySource = child;
      return true;
    },
    ownsHistoryCover(parent: Route<Name>, child: Route<Name>) {
      if (parent !== origin || !held || !history) return false;
      const { currentRoute } = navigation.getSnapshot();
      return (
        child === currentRoute &&
        (child === history || child === historySource) &&
        retained()
      );
    },
    /** The guarded source opener returns the exact route actually pushed. */
    openCitation(open: () => Route<Name> | null) {
      if (
        !current() ||
        navigation.getSnapshot().currentRoute !== detail ||
        navigation.getSnapshot().isTransitioning
      )
        return false;
      openingCitation = true;
      try {
        const opened = open();
        citation = opened?.name === 'source-detail' ? opened : undefined;
      } finally {
        openingCitation = false;
        current();
        for (const listener of listeners) listener();
      }
      return Boolean(
        citation && held && navigation.getSnapshot().currentRoute === citation,
      );
    },
    subscribe(listener: () => void) {
      if (held) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // The consumer must independently prove live local protection and the
    // child action epoch (including ordinary AppState ABA) before using it.
    captureActions() {
      const captured = actionEpoch;
      return () =>
        captured === actionEpoch &&
        current() !== undefined &&
        navigation.getSnapshot().currentRoute === detail &&
        !navigation.getSnapshot().isTransitioning;
    },
  };
}
