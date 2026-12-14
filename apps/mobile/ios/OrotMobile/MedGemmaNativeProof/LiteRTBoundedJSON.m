#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#import <Foundation/Foundation.h>
#import <stdbool.h>
#import <string.h>

// Envelope syntax only. The owning app must strictly decode transcript roles,
// allowed text content, tool calls, IDs and source authorization separately.
bool LRIsBoundedJSONObject(const char *bytes) {
    if (!bytes)
        return false;
    @autoreleasepool {
        size_t length = strnlen(bytes, 4096);
        if (!length || length == 4096)
            return false;
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
        return [[NSJSONSerialization JSONObjectWithData:data options:0
                                                  error:NULL] isKindOfClass:[NSDictionary class]];
    }
}
#endif
