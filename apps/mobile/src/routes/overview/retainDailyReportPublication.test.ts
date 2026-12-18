import { createDailyReportIdentity } from '@orot/domain';
import { createNavigationController } from '../../navigation/navigationController';
import type { SavedOverviewDailyReport } from './overviewDailyPublication';
import { retainDailyReportPublication } from './retainDailyReportPublication';

function setup() {
  const navigation = createNavigationController<
    'root' | 'overview-daily-summary' | 'elsewhere'
  >('root');
  const origin = navigation.getSnapshot().currentRoute;
  const detail = navigation.push('overview-daily-summary')!;
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  let owner = true;
  const initial: SavedOverviewDailyReport = {
    status: 'saved',
    value: {
      context: { identity },
      runId: 'synthetic-report',
      revision: 1,
    } as SavedOverviewDailyReport['value'],
    presentationOwner: () => owner,
  };
  let published: SavedOverviewDailyReport | undefined = initial;
  const lease = retainDailyReportPublication({
    navigation,
    origin,
    detail,
    initial,
    published: () => published,
  })!;
  return {
    initial,
    lease,
    navigation,
    publish(next: SavedOverviewDailyReport) {
      published = next;
    },
    revoke() {
      owner = false;
    },
  };
}

test('a new publication object for the same saved head does not blank an owned update', () => {
  const { initial, lease, publish } = setup();
  const update = lease.beginUpdate()!;
  const actions = lease.captureActions();
  const reread = { ...initial, presentationOwner: () => true };
  publish(reread);
  expect(lease.current()).toBe(initial);
  update.finish();
  expect(lease.current()).toBe(reread);
  expect(actions()).toBe(false);
  expect(lease.captureActions()()).toBe(true);
});

test.each(['run', 'revision', 'day', 'owner', 'route'] as const)(
  'a regenerate lease will not adopt a same-looking replacement across a changed %s',
  changed => {
    const { initial, lease, navigation, publish, revoke } = setup();
    const update = lease.beginUpdate()!;
    publish({
      ...initial,
      value: {
        ...initial.value,
        runId: changed === 'run' ? 'different-run' : initial.value.runId,
        revision: changed === 'revision' ? 2 : initial.value.revision,
        context: {
          ...initial.value.context,
          identity:
            changed === 'day'
              ? createDailyReportIdentity('2035-01-02', 'UTC')!
              : initial.value.context.identity,
        },
      },
      presentationOwner: () => true,
    });
    if (changed === 'owner') revoke();
    if (changed === 'route') navigation.push('elsewhere');
    update.finish();
    expect(lease.current()).toBeUndefined();
    expect(lease.captureActions()()).toBe(false);
  },
);
