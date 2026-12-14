#pragma once

#import <UIKit/UIKit.h>
#include <CommonCrypto/CommonDigest.h>
#include "AppleTranscriptRevisionRead.h"

// Private native witness construction on the canonical handle.
namespace orot::apple_transcript::witness {
inline bool mainProtection() {
    if (![NSThread isMainThread])
        return false;
    UIApplication *app = UIApplication.sharedApplication;
    return app.isProtectedDataAvailable && app.applicationState == UIApplicationStateActive;
}

inline std::string_view utf8(NSString *value) {
    const char *bytes = value.UTF8String;
    return bytes ? std::string_view(bytes, [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding])
                 : std::string_view{};
}

inline NSString *revision(sqlite3 *db, NSString *source) {
    CC_SHA256_CTX hash;
    CC_SHA256_Init(&hash);
    if (!orot::apple_transcript::sourceRows(db, utf8(source), [&](std::string_view row) {
            uint64_t size = row.size();
            CC_SHA256_Update(&hash, &size, sizeof(size));
            CC_SHA256_Update(&hash, row.data(), static_cast<CC_LONG>(row.size()));
            return true;
        }))
        return nil;
    unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256_Final(bytes, &hash);
    return [[NSData dataWithBytes:bytes length:sizeof(bytes)] base64EncodedStringWithOptions:0];
}

inline NSString *dataVersion(sqlite3 *db) {
    NSString *version = nil;
    const bool valid = orot::apple_transcript::read(
        db,
        "SELECT (SELECT data_version FROM pragma_data_version) || ':' || "
        "(SELECT schema_version FROM pragma_schema_version)",
        {}, -1, [&](std::string_view row) {
            version = [[NSString alloc] initWithBytes:row.data()
                                               length:row.size()
                                             encoding:NSUTF8StringEncoding];
            return version != nil;
        });
    return valid ? version : nil;
}

inline bool readPageSegments(sqlite3 *db, NSString *source, NSInteger index,
                             NSMutableArray *segments) {
    return orot::apple_transcript::pageRows(
        db, utf8(source), index * orot::apple_transcript::pageWidth, [&](std::string_view row) {
            NSData *bytes = [NSData dataWithBytes:row.data() length:row.size()];
            id segment = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nullptr];
            if (![segment isKindOfClass:NSDictionary.class])
                return false;
            [segments addObject:segment];
            return true;
        });
}
} // namespace orot::apple_transcript::witness
