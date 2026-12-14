// Private transport codec; the common Conversation graph still owns its
// caption, final response format, tool registration and policy.
struct TypedComposerDecode {
    std::string text;
    static bool Append(void *raw, const char *packet) noexcept;
    static bool Seal(void *raw) noexcept {
        return static_cast<TypedComposerDecode *>(raw)->text.find_first_not_of(" \n\r\t") !=
               std::string::npos;
    }
};

static NSData *ComposerUtf8(const std::string &text) {
    return [NSData dataWithBytes:text.data() length:text.size()];
}

bool TypedComposerDecode::Append(void *raw, const char *packet) noexcept {
    if (!packet || !raw)
        return false;
    constexpr size_t limit = 4096;
    const auto length = strnlen(packet, limit);
    if (!length || length >= limit)
        return false;
    @autoreleasepool {
        NSData *data = [NSData dataWithBytes:packet length:length];
        NSDictionary *frame = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
        if (![frame isKindOfClass:NSDictionary.class] || frame.count != 2 ||
            ![frame[@"role"] isEqual:@"assistant"])
            return false;
        NSArray *parts = frame[@"content"];
        if (![parts isKindOfClass:NSArray.class] || !parts.count)
            return false;
        auto &text = static_cast<TypedComposerDecode *>(raw)->text;
        for (NSDictionary *part in parts) {
            if (![part isKindOfClass:NSDictionary.class] || part.count != 2 ||
                ![part[@"type"] isEqual:@"text"] || ![part[@"text"] isKindOfClass:NSString.class])
                return false;
            NSData *bytes = [part[@"text"] dataUsingEncoding:NSUTF8StringEncoding
                                        allowLossyConversion:NO];
            if (!bytes || bytes.length > 32768 - text.size() ||
                (bytes.length && std::memchr(bytes.bytes, 0, bytes.length)))
                return false;
            try {
                if (bytes.length)
                    text.append(static_cast<const char *>(bytes.bytes), bytes.length);
            } catch (...) {
                return false;
            }
        }
        return true;
    }
}

static bool VerifyComposerFunction(const std::string &wire) {
    if (wire.empty() || wire.size() > 16384)
        return false;
    NSArray *root = [NSJSONSerialization JSONObjectWithData:ComposerUtf8(wire)
                                                    options:0
                                                      error:NULL];
    if (![root isKindOfClass:NSArray.class] || root.count != 1)
        return false;
    NSDictionary *tool = root.firstObject;
    if (![tool isKindOfClass:NSDictionary.class] || ![tool[@"type"] isEqual:@"function"])
        return false;
    NSDictionary *function = tool[@"function"];
    if (![function isKindOfClass:NSDictionary.class] ||
        ![function[@"name"] isEqual:@"europe-pmc-publication-search"])
        return false;
    NSDictionary *parameters = function[@"parameters"];
    if (![parameters isKindOfClass:NSDictionary.class] ||
        ![parameters[@"type"] isEqual:@"object"] ||
        ![parameters[@"additionalProperties"] isEqual:@NO] ||
        ![parameters[@"required"] isEqual:@[ @"topics" ]])
        return false;
    NSDictionary *properties = parameters[@"properties"];
    if (![properties isKindOfClass:NSDictionary.class] || properties.count != 1)
        return false;
    NSDictionary *topics = properties[@"topics"];
    if (![topics isKindOfClass:NSDictionary.class] || ![topics[@"type"] isEqual:@"array"] ||
        ![topics[@"minItems"] isEqual:@1] || ![topics[@"maxItems"] isEqual:@4])
        return false;
    NSDictionary *items = topics[@"items"];
    if (![items isKindOfClass:NSDictionary.class] || ![items[@"type"] isEqual:@"string"])
        return false;
    NSArray *values = items[@"enum"];
    if (![values isKindOfClass:NSArray.class])
        return false;
    // Closed vocabulary is also checked by the canonical JS tool before any
    // authorization. This signed transport refuses values outside that vocabulary.
    NSSet *allowed = [NSSet setWithArray:@[
        @"general_health",
        @"blood_pressure",
        @"heart_rate",
        @"heart_rhythm",
        @"physical_activity",
        @"walking",
        @"sleep",
        @"adult_sleep_duration",
        @"medication_adherence",
        @"medication_effects",
        @"nutrition",
        @"hydration",
        @"blood_glucose",
        @"oxygen_saturation",
        @"body_weight",
        @"body_temperature",
        @"respiratory_rate",
        @"stress",
        @"pain",
        @"fatigue",
        @"dizziness",
        @"headache"
    ]];
    return values.count == allowed.count && [[NSSet setWithArray:values] isEqualToSet:allowed];
}

static bool MakeComposerNativeProgram(const std::string &caption, const std::string &tools,
                                      int maxTokens,
                                      const std::shared_ptr<TypedComposerDecode> &decoded,
                                      orot::litert::PublicLiteratureNativeProgram &program) {
    if (!decoded || caption.empty() || caption.size() > 7000 || maxTokens < 1 || maxTokens > 4096 ||
        !VerifyComposerFunction(tools))
        return false;
    NSString *value = [[NSString alloc] initWithBytes:caption.data()
                                               length:caption.size()
                                             encoding:NSUTF8StringEncoding];
    NSData *captionJson =
        value ? [NSJSONSerialization dataWithJSONObject:value
                                                options:NSJSONWritingFragmentsAllowed
                                                  error:NULL]
              : nil;
    if (!captionJson.length || captionJson.length > 8192)
        return false;
    program = {std::string(static_cast<const char *>(captionJson.bytes), captionJson.length),
               tools,
               {},
               maxTokens,
               [](void *, const LiteRtLmStreamChunk *) {},
               decoded,
               {decoded.get(), TypedComposerDecode::Append, TypedComposerDecode::Seal},
               decoded};
    return true;
}
