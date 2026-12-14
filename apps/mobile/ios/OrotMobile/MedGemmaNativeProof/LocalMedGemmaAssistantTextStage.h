#pragma once

#import <Foundation/Foundation.h>
#include "VerifiedStopV2Outcome.h"
#include <cstring>
#include <string>

namespace orot::litert {

// Existing native assistant/text-only decoder. Staging alone never permits publication.
struct AssistantTextStage {
    static constexpr size_t maxTextBytes = 32 * 1024;
    std::string text;

    static bool Append(void *raw, const char *packet) noexcept {
        auto &out = static_cast<AssistantTextStage *>(raw)->text;
        if (!packet)
            return false;
        const size_t length = strnlen(packet, 4096);
        if (!length || length >= 4096)
            return false;
        @autoreleasepool {
            NSData *data = [NSData dataWithBytes:packet length:length];
            id root = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
            if (![root isKindOfClass:NSDictionary.class])
                return false;
            NSDictionary *object = root;
            if (object.count != 2 || ![object[@"role"] isEqual:@"assistant"])
                return false;
            id body = object[@"content"];
            if (![body isKindOfClass:NSArray.class] || [(NSArray *)body count] == 0)
                return false;
            for (id item in (NSArray *)body) {
                if (![item isKindOfClass:NSDictionary.class])
                    return false;
                NSDictionary *part = item;
                if (part.count != 2 || ![part[@"type"] isEqual:@"text"] ||
                    ![part[@"text"] isKindOfClass:NSString.class])
                    return false;
                NSData *text = [(NSString *)part[@"text"] dataUsingEncoding:NSUTF8StringEncoding];
                if (!text || text.length > maxTextBytes - out.size() ||
                    (text.length && std::memchr(text.bytes, 0, text.length)))
                    return false;
                if (text.length) {
                    try {
                        out.append(static_cast<const char *>(text.bytes), text.length);
                    } catch (...) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    static bool Seal(void *raw) noexcept {
        const auto &out = static_cast<AssistantTextStage *>(raw)->text;
        return out.find_first_not_of(" \f\n\r\t\v") != std::string::npos;
    }
    StagedDecoder Decoder() noexcept { return {this, Append, Seal}; }
};

} // namespace orot::litert
