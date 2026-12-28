import '../../../test-support/mocks/conversationExecution';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  providerSuccess,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ConversationScreen } from '../ConversationScreen';
import { optionalLiteratureReportFixture } from '../testSupport/optionalLiteratureReportFixture';
import { submitPossibilityFixture } from '../testSupport/semanticPossibilityBookmarkFixture';
import { syntheticAbstract } from '../testSupport/syntheticLiteraturePublication';

const { isAbsolute } = require('node:path') as {
  isAbsolute(path: string): boolean;
};

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

type Fixture = Awaited<ReturnType<typeof optionalLiteratureReportFixture>>;
const arms = ['record-only', 'record-plus-empty-literature'] as const;
const unusedCopy = 'Synthetic unused model copy.';
const scope: HealthContextScope = {
  kind: 'health_context_period',
  version: 1,
  topic: 'measurements',
  window,
};

async function mountAndRead(fixture: Fixture, includeEmptyLiterature: boolean) {
  const { f, item, submitted, question, search, generate, authorize } = fixture;
  const readIntent = generate.getMockImplementation()!;
  const lookup = search.getMockImplementation()!;
  const abstract = syntheticAbstract.abstract;
  const publicationId = `${syntheticAbstract.source}:${syntheticAbstract.recordId}`;

  // Hold both independent receipts constant. Only the terminal optional field
  // differs; the stock binder must still see consent, the abstract and the record.
  search.mockImplementation(async () => {
    await lookup();
    return { status: 'available', publications: [syntheticAbstract] };
  });
  generate.mockImplementation(async request => {
    const phase = generate.mock.calls.length;
    if (phase === 1) return readIntent(request);
    expect(phase).toBe(2);
    const prompt = JSON.stringify(request.messages);
    expect(prompt).toContain(item.evidenceId);
    expect(prompt).toContain(publicationId);
    expect(prompt).toContain(abstract);
    return providerSuccess<LanguageModelResponse>({
      text: JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: unusedCopy,
          localClaims: [
            {
              evidenceId: item.evidenceId,
              sourceRevision: item.sourceRevision,
              evidenceRevision: item.evidenceRevision,
              span: item.content,
            },
          ],
          ...(includeEmptyLiterature ? { literature: [] } : {}),
        },
        citations: [item.evidenceId],
      }),
      finishReason: 'complete',
      toolCalls: [],
    });
  });
  const open = jest.fn();
  const mounted = await render(
    <ConversationScreen
      onBack={jest.fn()}
      onOpenSource={open}
      onSend={submitted}
    />,
  );
  try {
    await submitPossibilityFixture(question);
    await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    const result = await submitted.mock.results[0]!.value;
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      'sleep',
      expect.objectContaining({ externalQueryConsented: true }),
    );
    expect(generate).toHaveBeenCalledTimes(2);
    const archive = await fixture.archives.read(fixture.id);
    let canonical: EvidenceReference | undefined;
    if (result.status === 'answer') {
      // Resolve the exact live alias in its issuing registry before closing
      // the fixture. A durable citation must name that original, not the alias.
      const live = result.citations[0];
      const owned = f.registry.resolve(item);
      canonical = live && f.registry.resolve(live);
      if (!canonical || !owned)
        throw new Error('The live source has no owned canonical identity.');
      const revision = healthContextRevision(scope, f.report);
      expect(canonical).toEqual(owned);
      expect(canonical.locator).toEqual(scope);
      expect(canonical).toMatchObject({
        sourceKind: 'personal_record',
        sourceRevision: revision,
        evidenceRevision: revision,
      });
      const source = await screen.findByRole('button', {
        name: '원문 근거 열기 건강 기록',
      });
      await fireEvent.press(source);
      expect(open).toHaveBeenCalledWith(result.citations[0]);
    } else {
      expect(archive).toBeNull();
      expect(open).not.toHaveBeenCalled();
    }
    return { result, archive, canonical };
  } finally {
    await mounted.unmount();
  }
}

test.each(arms)(
  'keeps only the admitted record through archive reopen (%s)',
  async mode => {
    await withReopenableDatabase(async connection => {
      expect(isAbsolute(connection.filename)).toBe(true);
      // Close the empty bootstrap handle; the real fixture owns the only
      // working connection during generation. No keeper or memory substitute.
      connection.disconnect();
      const fixture = await optionalLiteratureReportFixture(
        'unavailable',
        connection.filename,
      );
      const { result, archive, canonical } = await mountAndRead(
        fixture,
        mode === 'record-plus-empty-literature',
      ).finally(() => fixture.f.close());

      connection.reopen();
      const cold = await createConversationArtifactStorage(
        connection.database,
      ).read(fixture.id);
      expect(cold).toEqual(archive);
      expect(fixture.generate).toHaveBeenCalledTimes(2);
      expect(result.status).toBe('answer');
      if (result.status !== 'answer' || !cold || !canonical)
        throw new Error(
          'The eligible local-only reply did not survive reopen.',
        );

      const local = expect.objectContaining({
        sourceKind: 'personal_record',
        evidenceId: fixture.item.evidenceId,
        evidenceRevision: fixture.item.evidenceRevision,
      });
      expect(result.citations).toEqual([local]);
      expect(cold.citations).toEqual([canonical]);
      for (const text of [result.answer, cold.answer]) {
        expect(text).toContain(fixture.item.content);
        expect(text).not.toContain(syntheticAbstract.abstract);
        expect(text).not.toContain(unusedCopy);
      }
      expect(result).not.toHaveProperty('committedPossibilityOriginal');
      // Source-backed reports carry the display-only receipt, never the strict one.
      expect(result).toHaveProperty('committedOverviewPossibilityOriginal');
      expect(cold.possibilityOriginal).toBeUndefined();
      expect(cold.possibilityOverviewOriginal).toMatchObject({
        report: { version: 1 },
      });
    });
  },
);
