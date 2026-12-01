#import "OwnedSentPhotoGroupDatabase.h"
#include "OwnedSentPhotoGroupStore.h"

using orot::photo::GroupIntent;
using orot::photo::GroupStore;

@implementation OrotOwnedSentPhotoGroupReceipt
- (instancetype)initWithReply:(NSString *)reply
                      session:(NSString *)session
                   enrollment:(NSString *)enrollment
                       writer:(NSString *)writer
                      version:(int64_t)version
                   generation:(int64_t)generation
                      expires:(int64_t)expires
                        files:(NSArray<NSString *> *)files {
    self = [super init];
    if (self) {
        _reply = [reply copy];
        _session = [session copy];
        _enrollment = [enrollment copy];
        _writer = [writer copy];
        _version = version;
        _generation = generation;
        _expires = expires;
        _files = [[NSArray alloc] initWithArray:files copyItems:YES];
    }
    return self;
}
@end

namespace {
std::string field(NSString *value) {
    if (![value isKindOfClass:NSString.class] || value.length > 512)
        return {};
    NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 512)
        return {};
    return {static_cast<const char *>(bytes.bytes), bytes.length};
}

std::optional<GroupIntent> unpack(OrotOwnedSentPhotoGroupReceipt *receipt) {
    if (!receipt || receipt.files.count < 1 || receipt.files.count > 3)
        return std::nullopt;
    GroupIntent intent{field(receipt.reply),      field(receipt.session),
                       field(receipt.enrollment), field(receipt.writer),
                       receipt.version,           receipt.generation,
                       receipt.expires,           {}};
    for (NSString *file in receipt.files)
        intent.files.push_back(field(file));
    return intent;
}

OrotOwnedSentPhotoGroupReceipt *pack(const GroupIntent &intent) {
    NSMutableArray<NSString *> *files = [NSMutableArray arrayWithCapacity:intent.files.size()];
    for (const auto &file : intent.files) {
        NSString *address = [NSString stringWithUTF8String:file.c_str()];
        if (!address)
            return nil;
        [files addObject:address];
    }
    NSString *reply = [NSString stringWithUTF8String:intent.reply.c_str()];
    NSString *session = [NSString stringWithUTF8String:intent.session.c_str()];
    NSString *enrollment = [NSString stringWithUTF8String:intent.enrollment.c_str()];
    NSString *writer = [NSString stringWithUTF8String:intent.writer.c_str()];
    if (!reply || !session || !enrollment || !writer)
        return nil;
    return [[OrotOwnedSentPhotoGroupReceipt alloc] initWithReply:reply
                                                         session:session
                                                      enrollment:enrollment
                                                          writer:writer
                                                         version:intent.version
                                                      generation:intent.generation
                                                         expires:intent.expires
                                                           files:files];
}
} // namespace

@implementation OrotOwnedSentPhotoGroupDatabase {
    id<OrotOwnedSentPhotoConnection> _connection;
}
- (instancetype)initWithConnection:(id<OrotOwnedSentPhotoConnection>)connection {
    self = [super init];
    if (self)
        _connection = connection;
    return self;
}

- (BOOL)installSchemaWhileCurrent:(BOOL (^)(void))current {
    return [_connection
        withPhotoWrite:^BOOL(sqlite3 *db) {
          return GroupStore(db).installSchema();
        }
               current:current];
}

- (BOOL)mutate:(OrotOwnedSentPhotoMutation)mutation
       receipt:(OrotOwnedSentPhotoGroupReceipt *)receipt
           now:(int64_t)now
       current:(BOOL (^)(void))current {
    const auto intent = unpack(receipt);
    if (!intent || !current())
        return NO;
    return [_connection
        withPhotoWrite:^BOOL(sqlite3 *db) {
          const GroupStore store(db);
          switch (mutation) {
          case OrotOwnedSentPhotoMutationReserve:
              return store.reserve(*intent, now);
          case OrotOwnedSentPhotoMutationClaim:
              return store.claim(*intent, now);
          case OrotOwnedSentPhotoMutationAdopt:
              return store.adopt(*intent, now);
          }
          return NO;
        }
               current:current];
}

- (BOOL)ownsStagingReceipt:(OrotOwnedSentPhotoGroupReceipt *)receipt {
    const auto intent = unpack(receipt);
    return intent && [_connection withPhotoRead:^BOOL(sqlite3 *db) {
             return GroupStore(db).ownsStaging(*intent);
           }];
}

- (OrotOwnedSentPhotoGroupReceipt *)readCommittedReply:(NSString *)reply
                                            enrollment:(NSString *)enrollment {
    const auto exact = field(reply);
    const auto generation = field(enrollment);
    __block OrotOwnedSentPhotoGroupReceipt *receipt = nil;
    const BOOL admitted = [_connection withPhotoRead:^BOOL(sqlite3 *db) {
      const auto group = GroupStore(db).committed(exact, generation);
      if (group)
          receipt = pack(*group);
      return receipt != nil;
    }];
    return admitted ? receipt : nil;
}

- (BOOL)retirePendingAt:(int64_t)now
      revokedEnrollment:(NSString *)enrollment
                current:(BOOL (^)(void))current {
    const auto revoked = enrollment ? field(enrollment) : std::string("!");
    if (revoked.empty())
        return NO;
    return [_connection
        withPhotoWrite:^BOOL(sqlite3 *db) {
          return GroupStore(db).retirePending(now, revoked);
        }
               current:current];
}

- (NSString *)nextCleanupFile {
    __block NSString *file = nil;
    const BOOL admitted = [_connection withPhotoRead:^BOOL(sqlite3 *db) {
      const auto candidate = GroupStore(db).nextCleanup();
      if (candidate)
          file = [NSString stringWithUTF8String:candidate->c_str()];
      return file != nil;
    }];
    return admitted ? file : nil;
}

- (BOOL)confirmsCleanupFile:(NSString *)file {
    const auto exact = field(file);
    return [_connection withPhotoRead:^BOOL(sqlite3 *db) {
      return GroupStore(db).confirmCleanup(exact);
    }];
}

- (BOOL)finishCleanupFile:(NSString *)file current:(BOOL (^)(void))current {
    const auto exact = field(file);
    return [_connection
        withPhotoWrite:^BOOL(sqlite3 *db) {
          return GroupStore(db).finishCleanup(exact);
        }
               current:current];
}
@end
