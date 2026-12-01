#import "CanonicalOwnedSentPhotoConnection.h"
#import <React/RCTBridgeModule.h>

#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include "../../node_modules/@op-engineering/op-sqlite/ios/OrotLocalRuntimeHolder+OPSQLite.h"

@implementation OrotCanonicalOwnedSentPhotoConnection {
    std::shared_ptr<const opsqlite::CanonicalLocalOwnership> _owner;
    BOOL (^_commitGate)(BOOL (^finalize)(void));
}
- (nullable instancetype)initWithModuleRegistry:(id)registry
                                     commitGate:(BOOL (^)(BOOL (^)(void)))commitGate {
    if (!(self = [super init]) || ![registry isKindOfClass:RCTModuleRegistry.class] || !commitGate)
        return nil;
    id module = [(RCTModuleRegistry *)registry moduleForName:"OPSQLite" lazilyLoadIfNecessary:NO];
    if (![module isKindOfClass:OPSQLite.class])
        return nil;
    const auto holder = [(OPSQLite *)module orotInstalledRuntimeHolder];
    _owner = holder ? holder->canonicalOwner() : nullptr;
    _commitGate = [commitGate copy];
    return self.isOpen ? self : nil;
}

- (BOOL)isOpen {
    return _owner && _owner->isOpen();
}

- (BOOL)withPhotoRead:(BOOL (^)(sqlite3 *))read {
    if (!read || !self.isOpen)
        return NO;
    return _owner->withProtectedReadFence(
        [&](sqlite3 *db) { return _owner->isOpen() && read(db) && _owner->isOpen(); });
}

- (BOOL)withPhotoWrite:(BOOL (^)(sqlite3 *))write current:(BOOL (^)(void))current {
    if (!write || !current || !self.isOpen)
        return NO;
    const auto outcome = _owner->withProtectedWriteTransaction(
        [&](sqlite3 *db) { return current() && write(db) && current(); },
        [&](const std::function<bool()> &finalize) {
            const auto once = finalize;
            return _commitGate(^BOOL {
              return current() && once();
            });
        });
    // The canonical owner quarantines uncertain settlements before returning.
    return outcome == opsqlite::ProtectedWriteResult::committed;
}
@end
