import {
  vendorDependencies,
  vendorReexports,
} from '../testSupport/featureVendorScan';

/** Synthetic sources for each way a feature file can reach a vendor module. */
const file = 'agent/visitQuestions/synthetic-feature.ts';
const scan = (source: string, reexports = new Map<string, Set<string>>()) =>
  vendorDependencies(file, source, reexports);

describe('feature vendor dependency scan', () => {
  it('records named, default, type and namespace vendor imports', () => {
    expect(
      scan(
        [
          "import { a, type B, c as d } from '@orot/provider-openai';",
          "import type { E } from '@orot/provider-apple';",
          "import Thing, * as all from '../../providers/apple';",
          "import { x } from '@orot/model-runtime';",
        ].join('\n'),
      ),
    ).toEqual([
      '@orot/provider-apple#E',
      '@orot/provider-openai#B',
      '@orot/provider-openai#a',
      '@orot/provider-openai#c',
      'providers/apple#*',
      'providers/apple#default',
    ]);
  });

  it('keeps the Live factory and credential reader behind the same binding', () => {
    expect(
      scan(
        [
          "import { nativeLiveVoice as create, type RealtimeTranscript } from '../../voiceConversation/nativeRealtimeVoice';",
          "import { loadLiveCallSettings as credentials } from '../../voiceSettings/liveVoicePreferencesKeychain';",
          "import { bindLiveVoiceTransport } from '../../providers/selection/liveVoiceTransport';",
        ].join('\n'),
      ),
    ).toEqual([
      'voiceConversation/nativeRealtimeVoice#nativeLiveVoice',
      'voiceSettings/liveVoicePreferencesKeychain#loadLiveCallSettings',
    ]);
    expect(
      scan(
        "const shortcut = require('../../voiceConversation/nativeRealtimeVoice');",
      ),
    ).toEqual(['voiceConversation/nativeRealtimeVoice#*']);
    expect([
      ...vendorReexports(
        'providers/selection/shortcut.ts',
        "export { nativeLiveVoice as start } from '../../voiceConversation/nativeRealtimeVoice';",
      ),
    ]).toEqual(['start']);
  });

  it('resolves hyphenated and nested adapter modules', () => {
    expect(
      scan("import { visit } from '../../providers/apple/schema-helpers';"),
    ).toEqual(['providers/apple/schema-helpers#visit']);
    expect(
      scan("import { w } from '../../providers/apiKey/gemini-stream';"),
    ).toEqual(['providers/apiKey/gemini-stream#w']);
  });

  it('records side-effect, re-export, dynamic and require references', () => {
    expect(
      scan(
        [
          "import '@orot/provider-apple';",
          "export { a } from '@orot/provider-openai';",
          "export * from '../../providers/openai';",
          "const lazy = () => import('../../providers/selection/chatGPTServices');",
          "const legacy = require('@orot/provider-openai');",
          'const unknown = (name: string) => import(name);',
        ].join('\n'),
      ),
    ).toEqual([
      '<dynamic>#*',
      '@orot/provider-apple#*',
      '@orot/provider-openai#*',
      '@orot/provider-openai#a',
      'providers/openai#*',
      'providers/selection/chatGPTServices#*',
    ]);
  });

  it('counts provider id references so a new comparison changes the record', () => {
    const one = scan('const local = id === APPLE_PROVIDER_ID;');
    const two = scan(
      "const local = id === APPLE_PROVIDER_ID || 'chatgpt-plan:' === id || other === APPLE_PROVIDER_ID;",
    );
    expect(one).toEqual(['id:APPLE_PROVIDER_ID=1']);
    expect(two).toEqual(['id:APPLE_PROVIDER_ID=2', 'id:chatgpt-plan:=1']);
  });

  it('follows a vendor name re-exported by a neutral provider module', () => {
    const neutral = vendorReexports(
      'providers/selection/neutral.ts',
      [
        "import { secret } from '@orot/provider-openai';",
        "export { other } from '../apple/nativeBridge';",
        'export { secret };',
      ].join('\n'),
    );
    expect([...neutral].sort()).toEqual(['other', 'secret']);
    const reexports = new Map([['providers/selection/neutral', neutral]]);
    expect(
      scan(
        "import { secret, plain } from '../../providers/selection/neutral';",
        reexports,
      ),
    ).toEqual(['providers/selection/neutral#secret']);
    expect(
      scan(
        "import { plain } from '../../providers/selection/neutral';",
        reexports,
      ),
    ).toEqual([]);
  });
  it('follows a vendor name under its public alias, renamed or not', () => {
    const consumer =
      "import { makePlan, createChatGPTPlanProvider } from '../../providers/selection/forward';";
    for (const [forward, expected] of [
      [
        "export { createChatGPTPlanProvider as makePlan } from '@orot/provider-openai';",
        ['providers/selection/forward#makePlan'],
      ],
      [
        "export { createChatGPTPlanProvider } from '@orot/provider-openai';",
        ['providers/selection/forward#createChatGPTPlanProvider'],
      ],
      [
        "import { createChatGPTPlanProvider as plan } from '@orot/provider-openai';\nexport { plan as makePlan };",
        ['providers/selection/forward#makePlan'],
      ],
    ] as const) {
      const passed = vendorReexports('providers/selection/forward.ts', forward);
      const reexports = new Map([['providers/selection/forward', passed]]);
      expect(scan(consumer, reexports)).toEqual(expected);
    }
  });
});
