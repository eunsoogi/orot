#import "AppleTranscriptPages.h"
#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher/sqlite3.h"
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include "../../node_modules/@op-engineering/op-sqlite/ios/OrotLocalRuntimeHolder+OPSQLite.h"
#include "AppleTranscriptPageWitness.h"
#include "AppleTranscriptProtectionEpoch.h"
#include <mutex>

namespace {
orot::apple_transcript::ProtectionEpoch protection;
using namespace orot::apple_transcript::witness;
using namespace orot::apple_transcript;
} // namespace

void OrotSetAppleTranscriptProtected(BOOL available) { protection.set(available); }

NSString *OrotAppleProtectionEpoch(void) {
    const auto epoch = protection.load();
    return (epoch & 1) ? @(epoch).stringValue : @"";
}
@interface OrotAppleTranscriptEntry : NSObject {
  @public
    std::shared_ptr<const opsqlite::CanonicalLocalOwnership> owner;
    std::shared_ptr<const opsqlite::OrotCanonicalRetirement::Subscription> observation;
    std::shared_ptr<const opsqlite::OrotCanonicalRetirement::Subscription> protectionObservation;
    uint64_t epoch;
    orot::apple_transcript::PagePermits permits;
    NSDictionary<NSString *, NSString *> *receipt;
    sqlite3_int64 changes;
    NSString *externalVersion;
}
@end
@implementation OrotAppleTranscriptEntry
@end

@implementation OrotAppleTranscriptPages {
    std::mutex _operationsLock;
    NSMutableDictionary<NSString *, OrotAppleTranscriptEntry *> *_operations;
    BOOL _listening;
}

RCT_EXPORT_MODULE(OrotAppleTranscriptPages)

+ (BOOL)requiresMainQueueSetup {
    return YES;
}
- (dispatch_queue_t)methodQueue {
    return dispatch_get_main_queue();
}
- (NSArray<NSString *> *)supportedEvents {
    return @[ @"AppleTranscriptRetired" ];
}
- (void)startObserving {
    _listening = YES;
}
- (void)stopObserving {
    _listening = NO;
}

- (void)removeEntry:(NSString *)operation expected:(OrotAppleTranscriptEntry *)expected {
    {
        std::lock_guard lock(_operationsLock);
        OrotAppleTranscriptEntry *entry = _operations[operation];
        if (!entry || (expected && entry != expected))
            return;
        [_operations removeObjectForKey:operation];
    }
    if (_listening)
        [self sendEventWithName:@"AppleTranscriptRetired" body:operation];
}

// JS retirement occurs on the module queue; owner callbacks only enqueue
// and carry the original entry identity to avoid retiring a replacement.
RCT_EXPORT_METHOD(retire : (NSString *)operation) { [self removeEntry:operation expected:nil]; }

RCT_EXPORT_METHOD(open : (NSString *)operation source : (NSString *)source resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (__unused RCTPromiseRejectBlock)reject) {
    NSString *prefix = @"encounter-local-long-";
    if (!mainProtection() || ![operation hasPrefix:prefix] ||
        operation.length != prefix.length + 32 || source.length == 0 || source.length > 512) {
        resolve(nil);
        return;
    }
    id module = [self.moduleRegistry moduleForName:"OPSQLite" lazilyLoadIfNecessary:NO];
    const auto holder = [module isKindOfClass:OPSQLite.class]
                            ? [(OPSQLite *)module orotInstalledRuntimeHolder]
                            : nullptr;
    OrotAppleTranscriptEntry *entry = [OrotAppleTranscriptEntry new];
    entry->owner = holder ? holder->canonicalOwner() : nullptr;
    entry->epoch = protection.load();
    if (!entry->owner || !(entry->epoch & 1)) {
        resolve(nil);
        return;
    }
    NSString *token = NSUUID.UUID.UUIDString;
    __weak OrotAppleTranscriptPages *weakSelf = self;
    __weak OrotAppleTranscriptEntry *weakEntry = entry;
    const auto enqueueRetirement = [weakSelf, weakEntry, operation] {
        dispatch_async(dispatch_get_main_queue(), ^{
          OrotAppleTranscriptEntry *original = weakEntry;
          if (original)
              [weakSelf removeEntry:operation expected:original];
        });
    };
    entry->observation = entry->owner->observeRetirement(enqueueRetirement);
    entry->protectionObservation = protection.observe(entry->epoch, enqueueRetirement);
    const bool observing = entry->observation && entry->protectionObservation;
    const bool installed = observing && entry->owner->withProtectedReadFence([&](sqlite3 *db) {
        NSString *observed = revision(db, source);
        entry->changes = sqlite3_total_changes64(db);
        entry->externalVersion = dataVersion(db);
        if (!observed || !entry->externalVersion || !mainProtection() ||
            protection.load() != entry->epoch)
            return false;
        std::lock_guard lock(_operationsLock);
        if (!_operations)
            _operations = [NSMutableDictionary new];
        if (_operations[operation] || _operations.count >= 16)
            return false;
        entry->receipt = @{
            @"operation" : operation,
            @"source" : source,
            @"owner" : token,
            @"revision" : observed,
            @"protection" : [@(entry->epoch) stringValue],
        };
        _operations[operation] = entry;
        return true;
    });
    if (!installed)
        [self removeEntry:operation expected:entry];
    resolve(installed ? entry->receipt : nil);
}

// Database reservation precedes the operations lock. Owner retirement can
// enqueue while holding SQLite lifetime locks and never calls back inline.
- (BOOL)check:(NSDictionary *)claim
      inspect:(BOOL (^)(OrotAppleTranscriptEntry *, sqlite3 *))inspect {
    NSString *operation = claim[@"operation"];
    if (![operation isKindOfClass:NSString.class])
        return NO;
    OrotAppleTranscriptEntry *entry;
    {
        std::lock_guard lock(_operationsLock);
        entry = _operations[operation];
    }
    if (!entry || ![entry->receipt isEqualToDictionary:claim] || protection.load() != entry->epoch)
        return NO;
    return entry->owner->withProtectedReadFence([&](sqlite3 *db) {
        if (protection.load() != entry->epoch)
            return false;
        const auto changes = sqlite3_total_changes64(db);
        NSString *version = dataVersion(db);
        if (!version)
            return false;
        // Account for same-owner changes and independent WAL writers. The
        // receipt advances neither source nor revision when other tables change.
        if (changes != entry->changes || ![version isEqualToString:entry->externalVersion]) {
            if (![revision(db, entry->receipt[@"source"])
                    isEqualToString:entry->receipt[@"revision"]])
                return false;
            entry->changes = changes;
            entry->externalVersion = version;
        }
        std::lock_guard lock(_operationsLock);
        return _operations[operation] == entry && protection.load() == entry->epoch &&
               (!inspect || inspect(entry, db)) && protection.load() == entry->epoch;
    });
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(isCurrent : (NSDictionary *)claim) {
    return @([self check:claim inspect:nil]);
}

// Active SQLite write transactions verify transcript revision on the same handle;
// check native receipt ownership and protection without a nested read fence.
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(isProtectionCurrent : (NSDictionary *)claim) {
    NSString *operation = claim[@"operation"];
    if (![operation isKindOfClass:NSString.class])
        return @(NO);
    std::lock_guard lock(_operationsLock);
    OrotAppleTranscriptEntry *entry = _operations[operation];
    return @(entry && [entry->receipt isEqualToDictionary:claim] && entry->owner &&
             entry->owner->isOpen() && protection.load() == entry->epoch);
}

RCT_EXPORT_METHOD(readPage : (NSDictionary *)claim index : (NSInteger)index resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (__unused RCTPromiseRejectBlock)reject) {
    NSMutableArray *segments = [NSMutableArray array];
    const BOOL valid =
        mainProtection() && index >= 0 && index <= NSIntegerMax / pageWidth &&
        [self check:claim
            inspect:^BOOL(OrotAppleTranscriptEntry *entry, sqlite3 *db) {
              if (!entry->permits.canRead(index))
                  return NO;
              if (!readPageSegments(db, entry->receipt[@"source"], index, segments))
                  return NO;
              return mainProtection() && entry->permits.didRead(index, segments.count);
            }];
    if (!valid) {
        resolve(nil);
        return;
    }
    const BOOL done = segments.count <= pageWidth;
    if (!done)
        [segments removeLastObject];
    resolve(@{@"receipt" : claim, @"page" : @{@"segments" : segments, @"done" : @(done)}});
}
+ (BOOL)validateModelReceipt:(NSDictionary *)claim
                        page:(NSInteger)page
                         use:(NSInteger)use
                     content:(NSString *)content
              moduleRegistry:(RCTModuleRegistry *)registry
                  projection:(BOOL(NS_NOESCAPE ^)(NSArray<NSData *> *, NSString *))projection {
    if (!mainProtection() || page < 0 || page > NSIntegerMax / pageWidth || !projection)
        return NO;
    id module = [registry moduleForName:"OrotAppleTranscriptPages" lazilyLoadIfNecessary:NO];
    if (![module isKindOfClass:self])
        return NO;
    return [(OrotAppleTranscriptPages *)module
          check:claim
        inspect:^BOOL(OrotAppleTranscriptEntry *entry, sqlite3 *db) {
          if (!mainProtection() || !entry->permits.modelAllowed(page, PageUse(use), utf8(content)))
              return NO;
          NSMutableArray<NSData *> *rows = [NSMutableArray arrayWithCapacity:pageWidth];
          NSString *source = entry->receipt[@"source"];
          if (!orot::apple_transcript::pageRows(
                  db, utf8(source), page * pageWidth,
                  [&](std::string_view row) {
                      if (rows.count < pageWidth)
                          [rows addObject:[NSData dataWithBytes:row.data() length:row.size()]];
                      return true;
                  }) ||
              !rows.count || !projection(rows, source))
              return NO;
          return mainProtection() && entry->permits.authorize(page, PageUse(use), utf8(content));
        }];
}

- (void)invalidate {
    {
        std::lock_guard lock(_operationsLock);
        [_operations removeAllObjects];
    }
    [super invalidate];
}
@end
