#pragma once

#import <Foundation/Foundation.h>
#include <CoreFoundation/CoreFoundation.h>
#include <cstring>
#include <string>

namespace orot::litert {
namespace ordinary_wire {
constexpr size_t maxReplyBytes = 32 * 1024;
constexpr NSUInteger maxToolCalls = 16;
constexpr NSUInteger maxDeclarations = 64;

inline NSDictionary *Object(id value) {
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}
inline NSArray *Array(id value) { return [value isKindOfClass:NSArray.class] ? value : nil; }
inline NSString *String(id value) { return [value isKindOfClass:NSString.class] ? value : nil; }
inline NSString *Name(id value) {
    NSString *s = String(value);
    if (!s.length || s.length > 64)
        return nil;
    static NSCharacterSet *invalid = [[NSCharacterSet
        characterSetWithCharactersInString:
            @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"] invertedSet];
    return [s rangeOfCharacterFromSet:invalid].location == NSNotFound ? s : nil;
}

inline bool Encode(id value, std::string &out) {
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:value options:0 error:NULL];
    if (!bytes.length)
        return false;
    out.assign(static_cast<const char *>(bytes.bytes), bytes.length);
    return true;
}

inline bool IsTextPart(id value) {
    NSDictionary *part = Object(value);
    NSString *text = String(part[@"text"]);
    return part.count == 2 && [part[@"type"] isEqual:@"text"] && text &&
           [text rangeOfCharacterFromSet:[NSCharacterSet characterSetWithRange:NSMakeRange(0, 1)]]
                   .location == NSNotFound;
}

inline bool ReadTextContent(id value, bool emptyOK = false) {
    NSArray *content = Array(value);
    if (!content || (!emptyOK && !content.count))
        return false;
    for (id part in content)
        if (!IsTextPart(part))
            return false;
    return true;
}

// The transport validates the vendor wire and current offered names. Tool
// execution, argument-schema checks and permissions still belong to the shared graph.
inline NSDictionary *FunctionCall(id value, bool requiresId) {
    NSDictionary *call = Object(value);
    NSDictionary *function = Object(call[@"function"]);
    NSString *identifier = String(call[@"id"]);
    if (call.count != (requiresId   ? 3
                       : identifier ? 3
                                    : 2) ||
        ![call[@"type"] isEqual:@"function"] || function.count != 2 || !Name(function[@"name"]) ||
        !Object(function[@"arguments"]) ||
        ((requiresId || identifier) && (!identifier.length || identifier.length > 128)))
        return nil;
    return function;
}

inline NSSet<NSString *> *ReadDeclarations(NSArray *declarations) {
    if (!declarations || declarations.count > maxDeclarations)
        return nil;
    NSMutableSet<NSString *> *names = [NSMutableSet set];
    for (id entry in declarations) {
        NSDictionary *wrapper = Object(entry);
        NSDictionary *function = Object(wrapper[@"function"]);
        NSString *name = Name(function[@"name"]);
        id description = function[@"description"];
        if (wrapper.count != 2 || ![wrapper[@"type"] isEqual:@"function"] ||
            function.count != (description ? 3 : 2) || !name ||
            (description && !String(description)) || !Object(function[@"parameters"]) ||
            [names containsObject:name])
            return nil;
        [names addObject:name];
    }
    return names;
}

// Validate a transcript receipt as a matched assistant-call/result pair, not
// a new tool request. The caller already holds the shared graph's owned transcript.
inline bool ReadToolResults(NSDictionary *frame, NSMutableDictionary *pending) {
    NSArray *content = Array(frame[@"content"]);
    if (frame.count != 2 || !content.count || content.count > maxToolCalls)
        return false;
    for (id part in content) {
        NSDictionary *response = Object(part);
        NSString *identifier = String(response[@"id"]);
        NSString *name = Name(response[@"name"]);
        if (response.count != 4 || !identifier.length || !name ||
            ![response[@"type"] isEqual:@"tool_response"] || !response[@"response"] ||
            ![pending[identifier] isEqual:name])
            return false;
        [pending removeObjectForKey:identifier];
    }
    return true;
}

// Keep prefilling role-tagged history; the last user or verified tool receipt
// becomes the current turn on a fresh, owner-scoped native conversation.
struct OrdinaryInput {
    std::string system;
    std::string history;
    std::string turn;
    std::string tools;
    NSSet<NSString *> *offered = [NSSet set];
    int outputTokens = 512;
};

inline bool DecodeEnvelope(NSData *data, OrdinaryInput &out) {
    NSDictionary *packet = Object([NSJSONSerialization JSONObjectWithData:data
                                                                  options:0
                                                                    error:NULL]);
    NSArray *frames = Array(packet[@"messages"]);
    id requestTools = packet[@"tools"];
    id requireTool = packet[@"requireTool"];
    id maxTokens = packet[@"maxOutputTokens"];
    if (!frames.count || packet.count != 1 + !!requestTools + !!requireTool + !!maxTokens)
        return false;
    if (requestTools) {
        NSArray *tools = Array(requestTools);
        out.offered = ReadDeclarations(tools);
        if (!out.offered || (tools.count && !Encode(tools, out.tools)))
            return false;
    }
    if (requireTool && (CFGetTypeID((__bridge CFTypeRef)requireTool) != CFBooleanGetTypeID() ||
                        ![requireTool boolValue] || !out.offered.count))
        return false;
    if (maxTokens) {
        if (![maxTokens isKindOfClass:NSNumber.class] ||
            CFGetTypeID((__bridge CFTypeRef)maxTokens) == CFBooleanGetTypeID())
            return false;
        const double n = [maxTokens doubleValue];
        if (!(n >= 1 && n <= 4096) || n != static_cast<int>(n))
            return false;
        out.outputTokens = static_cast<int>(n);
    }
    NSMutableArray *history = [NSMutableArray array];
    NSMutableDictionary *pending = [NSMutableDictionary dictionary];
    NSMutableSet *seen = [NSMutableSet set];
    for (NSUInteger i = 0; i < frames.count; ++i) {
        NSDictionary *frame = Object(frames[i]);
        NSString *role = String(frame[@"role"]);
        const bool last = i + 1 == frames.count;
        if ([role isEqual:@"tool"]) {
            if (!ReadToolResults(frame, pending))
                return false;
        } else if (pending.count) {
            return false;
        } else if ([role isEqual:@"system"] || [role isEqual:@"user"]) {
            if (frame.count != 2 || !ReadTextContent(frame[@"content"]))
                return false;
            if ([role isEqual:@"system"]) {
                if (last || i != 0 || !Encode(frame[@"content"], out.system))
                    return false;
                continue;
            }
        } else if ([role isEqual:@"assistant"]) {
            NSArray *calls = Array(frame[@"tool_calls"]);
            id content = frame[@"content"];
            if ((calls && (!calls.count || calls.count > maxToolCalls)) ||
                frame.count != 1 + !!calls + !!content ||
                (content ? !ReadTextContent(content, calls.count > 0) : !calls.count))
                return false;
            for (NSDictionary *call in calls) {
                NSDictionary *function = FunctionCall(call, true);
                if (!function || [seen containsObject:call[@"id"]])
                    return false;
                [seen addObject:call[@"id"]];
                pending[call[@"id"]] = function[@"name"];
            }
        } else {
            return false;
        }
        if (last)
            return !pending.count && ([role isEqual:@"user"] || [role isEqual:@"tool"]) &&
                   Encode(frame, out.turn) && (!history.count || Encode(history, out.history));
        [history addObject:frame];
    }
    return false;
}

} // namespace ordinary_wire
} // namespace orot::litert
