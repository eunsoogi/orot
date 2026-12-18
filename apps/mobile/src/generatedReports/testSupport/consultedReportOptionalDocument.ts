import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import { ownsCanonicalDocumentPromptEvidence } from '../../aiFeatures/integration/canonicalDocumentPromptEvidence';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { EvidenceChunk } from '@orot/rag';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import {
  nativeLikeTokenCounter,
  nativeLikeTokens,
} from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import type { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { ContextTokenPiece } from '@orot/model-runtime';

const title = 'optional-synthetic-document-for-admission-only.pdf';
const document = syntheticCheckupDocument(
  '00000000-0000-4000-8000-000000000298',
  title,
);

export async function consultedOptionalDocument(
  f: Awaited<ReturnType<typeof setup>>,
  enabled: boolean,
  omit: boolean,
) {
  const counter = nativeLikeTokenCounter();
  if (!enabled) return { counter, document: undefined };
  await saveSyntheticDocument(f.db, document, '2035-03-01T00:00:00Z');
  const stock = toolsFor(
    undefined,
    {
      ...createLocalEvidenceData(f.db),
      repository: createLocalHealthEvidenceRepository(f.db),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: passThroughRag,
    },
    f.registry,
    6,
    true,
    'rag',
  ).find(tool => tool.id === 'local-medical-documents');
  if (!stock) throw Error('Missing the actual imported-document read port.');
  const budgetSawDocument = jest.fn();
  counter.countPieces.mockImplementation(
    async (pieces: readonly ContextTokenPiece[]) =>
      pieces.map(piece => {
        const text = 'text' in piece ? piece.text : JSON.stringify(piece.value);
        if (piece.kind === 'prompt' && text.includes(title)) {
          budgetSawDocument();
          if (omit) return 8192;
        }
        return nativeLikeTokens(text);
      }),
  );
  return {
    counter,
    document: {
      id: document.id,
      title,
      budgetSawDocument,
      tool: { ...stock, search: jest.fn(stock.search) },
      owns: (item: EvidenceItem) =>
        ownsCanonicalDocumentPromptEvidence(f.registry, item),
    },
  };
}

export async function consultedRankedPrior(
  f: Awaited<ReturnType<typeof setup>>,
) {
  const prior = registerHealthContextEvidence({
    registry: f.registry,
    read: f.read,
    report: await f.read(window, ['sleep']),
    scope: {
      kind: 'health_context_period',
      version: 1,
      window,
      topic: 'sleep',
    },
  });
  const hit: EvidenceChunk = {
    id: 'ranked-initial-sleep',
    text: prior.content,
    metadata: {
      sourceId: prior.sourceId,
      sourceRecordIds: [],
      evidenceId: prior.evidenceId,
      evidenceLocator: {
        kind: 'structured_record',
        recordId: prior.evidenceId,
      },
      effectiveTime: null,
      recordType: 'health_observation',
      reviewState: { status: 'unreviewed' },
    },
  };
  return { prior, hit };
}
