import { installProtection } from './overviewPossibilityFixture';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import { consent } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createOverviewHealthSummaryStorage } from '../overviewHealthSummaryRead';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from '../useOverviewHealthSummaryArtifact';
import { OverviewReportDetail } from '../OverviewReportNavigation';
export function Mounted(props: OverviewHealthSummaryOwner) {
  const body = useOverviewHealthSummaryArtifact(props);
  return (
    <OverviewReportDetail kind="health-summary">{body}</OverviewReportDetail>
  );
}
// Inject independent failures without replacing the SQLite reader or writer.
export async function setup(file?: string) {
  const { probe } = installProtection(true);
  const f = await overviewHealthSummaryFixture(file);
  // Each synthetic generation needs its own operation run.
  let run = 0;
  const services = createAiFeatureServices(consent, {
    ...f.dependencies,
    createOperationRunId: () => `summary-${++run}`,
  });
  const append = jest.spyOn(f.storage, 'append');
  const store = createConversationSessions(
    services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const open = jest.fn(async () =>
    createOverviewHealthSummaryStorage(
      f.database,
      f.artifactStorage,
      owner => owner === f.database,
    ),
  );
  const props = {
    active: true,
    store,
    services,
    openStorage: open,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  return { f, append, store, open, props, services, probe };
}
