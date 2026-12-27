/** One synthetic calendar the app may read, with no events in it. */
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => ({
    addEventStoreListener: () => ({ remove() {} }),
    listEventsInRange: async (fromInclusive: string, toExclusive: string) => ({
      access: 'fullAccess',
      events: [],
      query: {
        fromInclusive,
        toExclusive,
        resultLimit: null,
        complete: true,
        omittedEventCount: 0,
      },
    }),
  }),
}));
export {};
