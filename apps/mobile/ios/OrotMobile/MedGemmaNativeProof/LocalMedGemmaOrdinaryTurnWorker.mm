#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#import <Foundation/Foundation.h>
#include "LocalMedGemmaOrdinaryTurnWorker.h"
#include "LocalMedGemmaEngineLease.h"
#include "VerifiedStopV2Outcome.h"
#include <algorithm>
#include <chrono>
#include <cstring>
#include <thread>

namespace orot::model_install {
// Exact existing model-vault entry in LocalMedGemmaProtectedPreparationPort.mm.
std::unique_ptr<HeldRuntimeAsset> HoldOfficialMedGemmaForNativeTurn(RuntimeHashOwner);
} // namespace orot::model_install

namespace orot::litert {
namespace {
constexpr size_t maxInputBytes = 16 * 1024;
constexpr size_t maxTextBytes = 32 * 1024;
constexpr Tick workerBudget = 90'000'000'000;

struct Lifetime {
    model_install::RuntimeHashOwner witness;
    Tick deadline;
    bool retired = false;

    static bool Current(void *raw) {
        auto &self = *static_cast<Lifetime *>(raw);
        self.retired =
            self.retired || NativeContinuousNanos() >= self.deadline || !self.witness.current();
        return !self.retired;
    }
};

struct TextResult {
    std::string text;

    static bool Append(void *raw, const char *packet) noexcept {
        auto &out = static_cast<TextResult *>(raw)->text;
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
        const auto &out = static_cast<TextResult *>(raw)->text;
        return out.find_first_not_of(" \f\n\r\t\v") != std::string::npos;
    }
};
// Keep system text and prior role-tagged messages in the engine's standard
// prefill configuration; only the final user frame is sent as the next turn.
struct OrdinaryInput {
    std::string system;
    std::string history;
    std::string user;
};

bool encodeJSON(id value, std::string &out) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:NULL];
    if (!data.length)
        return false;
    out.assign(static_cast<const char *>(data.bytes), data.length);
    return true;
}

bool frameIsText(id value) {
    if (![value isKindOfClass:NSDictionary.class])
        return false;
    NSDictionary *frame = value;
    if (frame.count != 2 || ![frame[@"role"] isKindOfClass:NSString.class] ||
        ![frame[@"content"] isKindOfClass:NSArray.class] || ![frame[@"content"] count])
        return false;
    for (id item in frame[@"content"]) {
        if (![item isKindOfClass:NSDictionary.class])
            return false;
        NSDictionary *part = item;
        if (part.count != 2 || ![part[@"type"] isEqual:@"text"] ||
            ![part[@"text"] isKindOfClass:NSString.class])
            return false;
    }
    return true;
}

bool decodeEnvelope(NSData *data, OrdinaryInput &out) {
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (![parsed isKindOfClass:NSDictionary.class])
        return false;
    NSDictionary *packet = parsed;
    if (packet.count != 1 || ![packet[@"messages"] isKindOfClass:NSArray.class])
        return false;
    NSArray *frames = packet[@"messages"];
    if (!frames.count)
        return false;
    NSMutableArray *history = [NSMutableArray array];
    for (NSUInteger i = 0; i < frames.count; ++i) {
        if (!frameIsText(frames[i]))
            return false;
        NSDictionary *frame = frames[i];
        NSString *role = frame[@"role"];
        if (i + 1 == frames.count)
            return [role isEqual:@"user"] && encodeJSON(frame, out.user) &&
                   (!history.count || encodeJSON(history, out.history));
        if ([role isEqual:@"system"]) {
            if (i != 0 || !encodeJSON(frame[@"content"], out.system))
                return false;
        } else if ([role isEqual:@"user"] || [role isEqual:@"assistant"]) {
            [history addObject:frame];
        } else {
            return false;
        }
    }
    return false;
}
} // namespace

OrdinaryTurnResult RunOrdinaryLocalModelTurn(model_install::RuntimeHashOwner witness,
                                             std::string_view input, bool isMessageEnvelope) {
    const auto now = NativeContinuousNanos();
    OrdinaryTurnResult out{OrdinaryTurnResult::unavailable, {}};
    if (!witness.current() || !now || now > UINT64_MAX - workerBudget || input.empty() ||
        input.size() > maxInputBytes || input.find('\0') != std::string_view::npos)
        return out;

    @autoreleasepool {
        OrdinaryInput request;
        if (isMessageEnvelope) {
            NSData *data = [NSData dataWithBytes:input.data() length:input.size()];
            if (!decodeEnvelope(data, request))
                return out;
        } else {
            NSString *user = [[NSString alloc] initWithBytes:input.data()
                                                      length:input.size()
                                                    encoding:NSUTF8StringEncoding];
            if (!user || !encodeJSON(@{@"role" : @"user", @"content" : user}, request.user))
                return out;
        }

        Lifetime lifetime{witness, now + workerBudget};
        const model_install::RuntimeHashOwner owner{&lifetime, Lifetime::Current};
        auto installed = model_install::HoldOfficialMedGemmaForNativeTurn(owner);
        auto engine =
            LocalEngineLease::Open(std::move(installed), 512, owner,
                                   request.system.empty() ? nullptr : request.system.c_str(),
                                   request.history.empty() ? nullptr : request.history.c_str());
        if (!owner.current())
            return {OrdinaryTurnResult::cancelled, {}};
        if (!engine)
            return out;
        const auto beforeStart = NativeContinuousNanos();
        if (beforeStart >= lifetime.deadline)
            return {OrdinaryTurnResult::cancelled, {}};

        TextResult decoded;
        constexpr uint64_t workerOnly = 1;
        const Tick terminalBudget =
            std::min(lifetime.deadline - beforeStart, kVerifiedStopMaximumBudgetNs);
        VerifiedStopOutcome terminal(workerOnly, terminalBudget,
                                     {&decoded, TextResult::Append, TextResult::Seal});
        if (!owner.current())
            return {OrdinaryTurnResult::cancelled, {}};
        const auto started = terminal.Start(engine->TransferableLaneLease(), request.user.c_str());
        if (terminal.WorkerTookNativeLease())
            (void)engine.release();
        if (started != LRStarted) {
            (void)terminal.Poll();
            if (!owner.current())
                return {OrdinaryTurnResult::cancelled, {}};
            return out;
        }
        for (;;) {
            if (!owner.current())
                terminal.Retire(workerOnly);
            const auto result = terminal.Poll();
            if (!owner.current()) {
                terminal.Retire(workerOnly);
                (void)terminal.Poll();
                return {OrdinaryTurnResult::cancelled, {}};
            }
            if (result == VerifiedStopOutcome::State::kPending) {
                std::this_thread::sleep_for(std::chrono::milliseconds(8));
                continue;
            }
            if (result == VerifiedStopOutcome::State::kQuarantined)
                (void)terminal.Poll();
            if (result != VerifiedStopOutcome::State::kReady)
                return out;
            struct Delivery {
                TextResult &source;
                OrdinaryTurnResult &destination;
            } delivery{decoded, out};
            if (!terminal.Deliver(workerOnly, &delivery,
                                  [](void *raw) noexcept {
                                      auto &delivery = *static_cast<Delivery *>(raw);
                                      delivery.destination.text = std::move(delivery.source.text);
                                  }) ||
                !owner.current())
                return {OrdinaryTurnResult::cancelled, {}};
            out.state = OrdinaryTurnResult::complete;
            return out;
        }
    }
}
} // namespace orot::litert
#endif
