import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { conversationGeneratedTools } from '../../aiFeatures/integration/conversationGeneratedTools';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { appDataReads } from '../../conversationTools/appDataReads';
import { materialArchiveData } from '../../ragConversation/testSupport/expectMaterialArchive';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  markedPatternStates,
  patternAnswer,
  savePattern,
} from '../testSupport/markedPattern';

const otherAnswer = 'Synthetic text of a second reply';
const signal = new AbortController().signal;

/** The tool that the app offers a model or a voice call, and the discovery
 * reads behind it, which also open an answer on the screen. */
async function modelReads(db: SqlDatabase) {
  const registry = new LocalEvidenceReferenceRegistry();
  const { data } = materialArchiveData(db);
  const { tools } = conversationGeneratedTools(data, registry, undefined);
  const tool = tools.find(item => item.id === appDataReads.conversation);
  const discovery = await data.conversationArtifactDiscovery!(registry);
  return {
    tool: JSON.stringify(
      await tool!.search({
        operationRunId: 'run',
        operationKey: 'search',
        input: { query: 'Synthetic' },
        allowedScope: { sourceKinds: ['generated_artifact'] },
        resultLimit: 5,
        maxPayloadBytes: 20_000,
        executionLimits: 'unbounded',
        signal,
      } as never),
    ),
    direct: JSON.stringify([
      await discovery.read('pattern', signal),
      await discovery.read('other', signal),
    ]),
    session: JSON.stringify(
      await discovery.readSession({ sessionId: 'selected', signal }),
    ),
  };
}

test.each([
  ['readable', async () => {}, true],
  ...markedPatternStates.map(([name, close]) => [name, close, false] as const),
] as const)(
  'a model gets the text of a comparison only while it is readable: %s',
  async (_name, close, readable) => {
    const f = await setup();
    try {
      await savePattern(f);
      await f.save('other', { answer: otherAnswer });
      await close(f.db);
      for (const text of Object.values(await modelReads(f.db))) {
        expect(text.includes(patternAnswer)).toBe(readable);
        expect(text).toContain(otherAnswer);
      }
    } finally {
      f.close();
    }
  },
);

test('a mark on an answer of another kind keeps it on the screen and from a model', async () => {
  const f = await setup();
  try {
    await f.save('other', { answer: otherAnswer });
    const before = await modelReads(f.db);
    expect(before.tool).toContain(otherAnswer);
    await f.db.execute(
      "INSERT INTO conversation_invalid_parents VALUES ('other')",
    );
    const { tool, ...screen } = await modelReads(f.db);
    expect(before).toMatchObject(screen);
    // The lookup tool applies the one rule for model use (#4624).
    expect(tool).not.toContain(otherAnswer);
  } finally {
    f.close();
  }
});
