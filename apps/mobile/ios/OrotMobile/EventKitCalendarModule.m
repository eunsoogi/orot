#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (EventKitCalendarModule, RCTEventEmitter)
RCT_EXTERN_METHOD(requestEventAccess : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(readEventSourceState : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(listUpcomingEvents : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(listScheduleUpcomingEvents : (NSString *)fromInclusive toExclusive : (NSString *)
                      toExclusive resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(requestAccessAndListUpcomingEvents : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(findEvent : (NSString *)calendarEventIdentifier occurrenceDate : (
    NSString *_Nullable)occurrenceDate floatingOccurrenceAt : (NSString *_Nullable)
                      floatingOccurrenceAt resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(listEventsInRange : (NSString *)fromInclusive toExclusive : (NSString *)
                      toExclusive resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(listScheduleEventsInRange : (NSString *)from toExclusive : (
    NSString *)toExclusive sourceOwner : (NSString *)sourceOwner resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(areScheduleTimelineSourceReceiptsCurrent : (NSString *)sourceOwner receipts : (
    NSArray<NSString *> *)receipts resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
