import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  bindCatalogDeletionSelection,
  bindCatalogRowOwner,
  bindRecentRemovalSelection,
  bindSelectedRecentSummary,
} from '../../generatedReports/catalogRowOwner';
import { useGeneratedReportDetailRemoval } from '../../generatedReports/GeneratedReportDetailRemoval';
import { exactRow } from '../../generatedReports/otherCatalogExclusions';
import type { GeneratedReportRow } from '../../generatedReports/types';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { savedReportIdentity } from '../../storage/savedReportIdentity';

declare const require: (
  path: '../../storage/secureDatabase',
) => typeof import('../../storage/secureDatabase');

type Route = { ownership?: NavigationRouteOwnership; back: () => void };
const DetailRoute = createContext<Route | undefined>(undefined);
export const OverviewRemovalRoute = DetailRoute.Provider;

/** Resolve the catalog selection only for a live detail. Neither the
 * dashboard nor an archived conversation citation grants deletion rights. */
export function OverviewReportRemoval({
  body,
  current,
  presented = current,
}: {
  body: object;
  presented?: () => boolean;
  current: () => boolean;
}) {
  const route = useContext(DetailRoute);
  const ownership = route?.ownership;
  const identity = savedReportIdentity(body);
  const eligible = Boolean(ownership?.isCurrent() && identity && presented());
  const latest = useRef(current);
  latest.current = current;
  const [selection, setSelection] = useState<{
    body: object;
    ownership: NavigationRouteOwnership;
    row: GeneratedReportRow;
  }>();
  const admitted =
    eligible &&
    ((selection?.body === body && selection.ownership === ownership) ||
      current());
  useLayoutEffect(() => {
    if (!admitted || !ownership || !identity) return;
    const { database, id, kind, createdAt, version } = identity;
    const {
      isCurrentLocalAgentMemoryDatabase: owns,
    } = require('../../storage/secureDatabase');
    const confirmNative = bindLocalProtectedDataGeneration();
    if (!confirmNative) return;
    let active = true;
    const owner = () => active && owns(database);
    const live = () => owner() && ownership.isCurrent() && latest.current();
    const origin = kind === 'possibilities' ? 'conversation' : 'summary';
    const row: GeneratedReportRow = {
      key: origin + ':' + id,
      id,
      kind,
      origin,
      createdAt,
      removalVersion: version,
      unavailable: false,
    };
    const select = async () => {
      if (
        !live() ||
        !(await confirmNative()) ||
        !live() ||
        !(await exactRow(database, row, true)) ||
        !live() ||
        !(await confirmNative()) ||
        !live()
      )
        return;
      bindCatalogRowOwner(row, owner);
      // A displayed row can span multiple unlocks. Capture a fresh native
      // generation per deletion, still binding the whole prompt and write.
      bindSelectedRecentSummary(row, {
        database,
        verify: async valid => valid() && live(),
      });
      bindRecentRemovalSelection(row, {
        version,
        confirmNative,
        bindGesture: bindLocalProtectedDataGeneration,
      });
      bindCatalogDeletionSelection(row);
      setSelection({ body, ownership, row });
    };
    select().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [body, identity, ownership, admitted]);
  return eligible &&
    route &&
    ownership &&
    selection?.body === body &&
    selection.ownership === ownership ? (
    <Removal
      row={selection.row}
      ownership={ownership}
      current={current}
      presented={presented}
      back={route.back}
    />
  ) : null;
}

function Removal({
  row,
  ownership,
  current,
  presented,
  back,
}: Route & {
  presented: () => boolean;
  row: GeneratedReportRow;
  ownership: NavigationRouteOwnership;
  current: () => boolean;
}) {
  useGeneratedReportDetailRemoval({
    row,
    ownership,
    current,
    presented,
    visible: true,
    revision: 1,
    routeCurrent: () => ownership.isCurrent(),
    onDeleted: async () => {
      back();
      return true;
    },
  });
  return null;
}
