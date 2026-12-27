import '../../../../test-support/mocks/unlockedDevice';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import type { StagedMedicalDocument } from '../../../medicalDocuments/medicalDocumentNativeBridge';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import {
  passThroughRag,
  saveSyntheticDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { parseSavedMedicalDocumentContext } from '../../../generatedReports/medicalDocumentReportDisplay';
import { createAiFeatureServices } from '../featureServices';
import { localData } from './featureServiceFixtures';
import type { AiFeatureServices } from '../featureServiceTypes';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ColdConversationSourceOwner } from '../coldConversationSourceResolvers';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from './stockConversationTemplateTransport';
import { syntheticDocumentPossibilityModel } from './syntheticDocumentPossibilityModel';

const prompt = '질병 가능성 보고서를 작성해 줘';
const FINDING = '가져온 문서에 검사 수치가 기록돼 있어요.';

type Seed = {
  readonly document: StagedMedicalDocument;
  readonly examAt?: string;
};

export async function broadPossibilityDocumentReport(
  seeds: readonly Seed[],
  reopen = false,
  assertLongPage?: { readonly admitted: string; readonly omitted: string },
) {
  const model = syntheticDocumentPossibilityModel(FINDING, {
    tool: 'local-medical-documents',
    query: '질병 가능성 보고서',
  });
  const wire: string[] = [];
  const openOriginal = jest.fn(
    (
      services: AiFeatureServices,
      reference: EvidenceReference,
      owner: ColdConversationSourceOwner,
    ) =>
      services.readColdConversationSource!(
        owner,
        reference,
        new AbortController().signal,
      ),
  );
  stockConversationTemplateTransport(
    conversationTemplateAdapters[0]!,
    () => 'possibilities',
    request => {
      if (assertLongPage) wire.push(JSON.stringify(request));
      return model.respond(request);
    },
  );
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      if (!(await repository.get('source_record', seeds[0]!.document.id)))
        for (const seed of seeds)
          await saveSyntheticDocument(database, seed.document, seed.examAt);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest.mocked(openLocalStorage).mockResolvedValue(repository);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === database);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        ...createLocalEvidenceData(database),
        rag: passThroughRag,
        repository: createLocalHealthEvidenceRepository(database),
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      const dependencies = {
        loadLocalData: async () => data,
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    {
      archiveOwner: true,
      overview: true,
      onOpenArchivedSource: assertLongPage ? openOriginal : undefined,
    },
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  try {
    await feature.mount();
    await screen.findByText(
      '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
    );
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      prompt,
    );
    await waitFor(() =>
      expect(screen.getByTestId('rag-conversation-send').props.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      screen.getByTestId('rag-conversation-send').props.onComposerPress();
    });
    await waitFor(async () => {
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      );
    });
    const [completion] = await feature.storage().listCompletionIdentities();
    const saved = await feature.storage().read(completion!.messageId);
    const spans = new Set(
      saved?.sources.flatMap(source =>
        'records' in source
          ? source.records
              .filter(row => row.kind === 'evidence_span')
              .map(row => row.id)
          : [],
      ),
    );
    // Documents with at least one page in the saved report input.
    const read = seeds
      .filter(seed => seed.document.sections.some(s => spans.has(s.id)))
      .map(seed => seed.document.displayName);
    const notices = parseSavedMedicalDocumentContext(
      saved?.medicalDocuments,
    )?.notices;
    const rangeReceipts = (saved?.sources ?? []).flatMap(source =>
      'records' in source && source.documentExcerptCoverage
        ? [source.documentExcerptCoverage]
        : [],
    );
    if (reopen) {
      await feature.reopen();
      const reopened = await feature.storage().read(completion!.messageId);
      expect(reopened?.sources).toEqual(saved?.sources);
      expect(reopened?.medicalDocuments).toEqual(saved?.medicalDocuments);
    }
    if (assertLongPage) {
      expect(wire.length).toBeGreaterThanOrEqual(2);
      for (const request of wire)
        expect(request).not.toContain(assertLongPage.omitted);
      expect(
        wire.some(request => request.includes(assertLongPage.admitted)),
      ).toBe(true);
      const encoded = (
        await feature
          .database()
          .execute(
            'SELECT result_json FROM conversation_artifacts WHERE id = ?',
            [completion!.messageId],
          )
      ).rows[0]?.result_json;
      if (typeof encoded !== 'string')
        throw new Error('Missing encoded synthetic report.');
      expect(encoded).not.toContain(assertLongPage.omitted);
      expect(JSON.parse(encoded).sources).toEqual(saved?.sources);
      expect(openOriginal).not.toHaveBeenCalled();
      await fireEvent.press(
        await screen.findByTestId('generated-report-source-citation-0'),
      );
      await waitFor(() => expect(openOriginal).toHaveBeenCalledTimes(1));
      const [services, reference, owner] = openOriginal.mock.calls[0]!;
      const repository = createRecordRepository(feature.database());
      const span = await repository.get(
        'evidence_span',
        seeds[0]!.document.sections[0]!.id,
      );
      expect(span?.text).toContain(assertLongPage.omitted);
      expect(await openOriginal.mock.results[0]!.value).toMatchObject({
        status: 'available',
        document: {
          sourceKind: 'personal_record',
          records: expect.arrayContaining([
            { kind: 'evidence_span', record: span },
            {
              kind: 'source_record',
              record: expect.objectContaining({ id: seeds[0]!.document.id }),
            },
          ]),
        },
      });
      const signal = new AbortController().signal;
      const readSource = (selected = owner) =>
        services.readColdConversationSource!(selected, reference, signal);
      expect(
        await readSource({
          ...owner,
          sessionVersion: owner.sessionVersion + 1,
        }),
      ).toEqual({ status: 'unavailable' });
      if (!span) throw new Error('The original synthetic evidence is missing.');
      const edited = {
        ...span,
        text: span.text.replace(assertLongPage.omitted, '수정된 합성 행'),
      };
      await repository.transaction(writer =>
        writer.put('evidence_span', edited),
      );
      // The link opens the page as it is now.
      expect(await readSource()).toMatchObject({
        status: 'available',
        document: {
          records: expect.arrayContaining([
            { kind: 'evidence_span', record: edited },
          ]),
        },
      });
    }
    return { read, pages: spans.size, notices, rangeReceipts };
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
}
