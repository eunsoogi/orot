#pragma once

#include "LocalMedGemmaOrdinaryToolFrames.h"

namespace orot::litert::ordinary_wire {
struct Reply {
    NSSet<NSString *> *offered;
    NSMutableArray *calls = [NSMutableArray array];
    std::string text;
    std::string json;

    // Only the vendor's configured internal reasoning channel may be ignored.
    // Its bytes are never copied to app output, saved history or tool results.
    static bool IsInternalReasoning(NSDictionary *frame) {
        NSDictionary *channels = Object(frame[@"channels"]);
        NSString *reasoning = String(frame[@"reasoning_content"]);
        return frame.count == 3 && channels.count == 1 && reasoning &&
               [reasoning isEqual:String(channels[@"thought"])];
    }

    static bool Append(void *raw, const char *packet) noexcept {
        auto &reply = *static_cast<Reply *>(raw);
        const size_t length = packet ? strnlen(packet, 4096) : 0;
        if (!length || length >= 4096)
            return false;
        @autoreleasepool {
            NSData *bytes = [NSData dataWithBytes:packet length:length];
            NSDictionary *frame = Object([NSJSONSerialization JSONObjectWithData:bytes
                                                                         options:0
                                                                           error:NULL]);
            if (![frame[@"role"] isEqual:@"assistant"])
                return false;
            if (IsInternalReasoning(frame))
                return true;
            NSArray *content = Array(frame[@"content"]);
            NSArray *calls = Array(frame[@"tool_calls"]);
            if ((!content && !calls.count) || (calls && !calls.count) ||
                frame.count != 1 + (content ? 1 : 0) + (calls ? 1 : 0) ||
                (content && !ReadTextContent(content, calls.count > 0)) ||
                calls.count > maxToolCalls - reply.calls.count)
                return false;
            for (id entry in calls) {
                NSDictionary *function = FunctionCall(entry, false);
                if (!function || ![reply.offered containsObject:function[@"name"]])
                    return false;
                [reply.calls addObject:function];
            }
            for (NSDictionary *part in content) {
                NSData *utf8 = [part[@"text"] dataUsingEncoding:NSUTF8StringEncoding];
                if (!utf8 || utf8.length > maxReplyBytes - reply.text.size())
                    return false;
                try {
                    if (utf8.length)
                        reply.text.append(static_cast<const char *>(utf8.bytes), utf8.length);
                } catch (...) {
                    return false;
                }
            }
            return true;
        }
    }

    static bool Seal(void *raw) noexcept {
        auto &reply = *static_cast<Reply *>(raw);
        @autoreleasepool {
            const bool tools = reply.calls.count > 0;
            if (!tools && reply.text.find_first_not_of(" \f\n\r\t\v") == std::string::npos)
                return false;
            NSString *text = [[NSString alloc] initWithBytes:reply.text.data()
                                                      length:reply.text.size()
                                                    encoding:NSUTF8StringEncoding];
            if (!text)
                return false;
            try {
                return Encode(tools ? @{
                           @"status" : @"tool_calls",
                           @"text" : text,
                           @"toolCalls" : reply.calls
                       }
                                    : @{@"status" : @"complete", @"text" : text},
                              reply.json) &&
                       reply.json.size() <= maxReplyBytes;
            } catch (...) {
                return false;
            }
        }
    }
};
} // namespace orot::litert::ordinary_wire
