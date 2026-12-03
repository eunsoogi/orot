import { useCallback, useEffect, useRef, useState } from 'react';
import { AppRegistry, NativeModules, Text } from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import { SavedMemoryLoaderContext } from '../src/memory/SavedMemoryLoaderContext';
import { loadUnifiedLocalMemories } from '../src/memory/unifiedSavedMemories';
import { seedMemoryHistory } from './memoryHistorySeed';
import { readingMemories, seedRecordsReading } from './recordsReadingFixture';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
const manager = NativeModules.SettingsManager;
const settings = manager?.settings ?? manager?.getConstants?.().settings ?? {};

/** Real App navigation and encrypted originals, with no new manual-input UI or provider calls. */
function MemoryHistoryEntry() {
  const [state, setState] = useState('loading');
  const attempts = useRef(0);
  useEffect(() => {
    const seed = async () => {
      await seedMemoryHistory(settings.OROT_TEST_MEMORY_SEED);
      if (settings.OROT_TEST_MEMORY_SEED === 'historical') {
        const { seedHistoricalMemory } = await import('./historicalMemorySeed');
        await seedHistoricalMemory(await openLocalAgentMemoryDatabase());
      } else if (settings.OROT_TEST_MEMORY_SEED === 'reading') {
        await seedRecordsReading(await openLocalAgentMemoryDatabase());
      }
    };
    seed().then(
      () => setState('ready'),
      () => setState('failed'),
    );
  }, []);
  const load = useCallback(async () => {
    attempts.current += 1;
    if (
      settings.OROT_TEST_SCENARIO === 'manual-history-recovery' &&
      attempts.current === 1
    )
      throw new Error('Synthetic test-only memory-read failure.');
    const rows = await loadUnifiedLocalMemories();
    return settings.OROT_TEST_MEMORY_SEED === 'reading'
      ? [...readingMemories, ...rows]
      : rows;
  }, []);
  if (state !== 'ready')
    return <Text testID="memory-fixture-state">{state}</Text>;
  // The historical case must reach the stock selected-detail reader and native protection.
  if (settings.OROT_TEST_MEMORY_SEED === 'historical') return <App />;
  // This injected reader retains normal privacy guards but does not schedule projection maintenance.
  return (
    <SavedMemoryLoaderContext.Provider value={load}>
      <App />
    </SavedMemoryLoaderContext.Provider>
  );
}
AppRegistry.registerComponent(appName, () => MemoryHistoryEntry);
