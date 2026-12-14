// Included in the real typed factory after SurfaceDelivery/Registration.
class TypedComposerWorkerOperation final
    : public std::enable_shared_from_this<TypedComposerWorkerOperation> {
    using Selected = OrotLocalMedGemmaTypedSelectionWitness;
    using Outcome = orot::litert::PublicLiteratureWorkerOutcome;
    using Pending = orot::litert::PublicLiteratureNativePending;
    using Prepared = std::function<void(Runtime &, bool)>;
    using Offered = std::function<void(Runtime &, const Pending &)>;
    using Finished = std::function<void(Runtime &, Outcome)>;

  public:
    TypedComposerWorkerOperation(std::shared_ptr<SurfaceDelivery> surface,
                                 OrotComposerTypedNativeSubmission *submission,
                                 std::string exactDraft)
        : surface_(std::move(surface)), submission_(submission), draft_(std::move(exactDraft)) {}

    ~TypedComposerWorkerOperation() { Retire(); }
    const std::string &PressedDraft() const noexcept { return draft_; }
    bool HasIssuedSelection(Runtime &runtime) const { return selection_ && IsCurrent(runtime); }
    bool IsCurrent(Runtime &runtime) const {
        return CurrentRuntime(runtime) && (!selection_ || [selection_ isCurrent]);
    }

    // Invoked by the exact registered native Submit callback, never by an
    // observer id or a JS-provided draft/selection bit.
    bool Prepare(Runtime &runtime, Prepared done) {
        if (!CurrentRuntime(runtime) || preparing_ || !done)
            return false;
        preparing_ = true;
        auto weak = weak_from_this();
        dispatch_async(dispatch_get_main_queue(), ^{
          auto owner = weak.lock();
          if (!owner || !owner->Live())
              return;
          [owner->submission_ claimTypedSelectionWithCompletion:^(Selected *selection) {
            auto exact = weak.lock();
            if (!exact || !exact->Live() || !selection ||
                ![exact->submission_ beginGraphOwnership]) {
                [selection retire];
                if (exact)
                    exact->ToRuntime([done](Runtime &rt, auto &) { done(rt, false); });
                return;
            }
            exact->ToRuntime([selection, done](Runtime &rt, auto &self) {
                self.selection_ = selection;
                done(rt, true);
            });
          }];
        });
        return true;
    }

    bool Start(Runtime &runtime, orot::litert::PublicLiteratureNativeProgram program,
               Offered offered, Finished finished) {
        if (!CurrentRuntime(runtime) || !selection_ || started_ || !offered || !finished)
            return false;
        if (!EncodeOriginalPrompt(program.owned_prompt))
            return false;
        started_ = true;
        auto weak = weak_from_this();
        auto worker = orot::litert::StartPublicLiteratureNativeWorker(
            selection_, std::move(program),
            [weak, offered](Pending pending) {
                if (auto self = weak.lock()) {
                    self->ToRuntime(
                        [pending = std::move(pending), offered](Runtime &rt, auto &owner) {
                            owner.pending_ = pending;
                            offered(rt, *owner.pending_);
                        });
                }
            },
            [weak, finished](Outcome outcome) {
                if (auto self = weak.lock()) {
                    self->ToRuntime([outcome, finished](Runtime &rt, auto &owner) {
                        if (outcome == Outcome::kVerifiedStop && !owner.Confirm(rt, outcome)) {
                            finished(rt, Outcome::kUnavailable);
                            return;
                        }
                        finished(rt, outcome);
                    });
                }
            });
        worker_ = std::move(worker);
        return static_cast<bool>(worker_);
    }

    bool Stage(Runtime &runtime, const jsi::Object &canonicalOffer, std::string run,
               std::string operation, std::string nativeCallLabel) {
        if (!CurrentRuntime(runtime) || !worker_ || !pending_ || publication_)
            return false;
        publication_ =
            BindCanonicalGraphPublication(runtime, surface_, worker_, *pending_, std::move(run),
                                          std::move(operation), std::move(nativeCallLabel));
        return StageCanonicalGraphResult(publication_, runtime, canonicalOffer);
    }

    void Retire() noexcept {
        if (retired_.exchange(true, std::memory_order_acq_rel))
            return;
        auto *submission = submission_;
        // The submission owns the UIKit/short lease; its owner checks handle
        // cancellation even if a runtime callback has already been removed.
        dispatch_async(dispatch_get_main_queue(), ^{
          [submission retire];
        });
    }

  private:
    bool EncodeOriginalPrompt(std::string &wire) const {
        NSString *draft = [[NSString alloc] initWithBytes:draft_.data()
                                                   length:draft_.size()
                                                 encoding:NSUTF8StringEncoding];
        NSString *pressed =
            [draft stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if (!pressed.length || wire.empty() || wire.size() > 32000)
            return false;
        NSData *payload = [NSData dataWithBytes:wire.data() length:wire.size()];
        NSArray *input = [NSJSONSerialization JSONObjectWithData:payload options:0 error:NULL];
        if (![input isKindOfClass:NSArray.class] || input.count != 3)
            return false;
        NSDictionary *message = input[0];
        NSString *references = input[1];
        NSDictionary *contract = input[2];
        if (![references isKindOfClass:NSString.class] ||
            ![references hasPrefix:@"Allowed citation references ("] ||
            ![references hasSuffix:@"\n[]"])
            return false;
        if (![contract isKindOfClass:NSDictionary.class] || contract.count != 2 ||
            ![contract[@"outputRequirements"] isKindOfClass:NSString.class] ||
            ![contract[@"responseSchema"] isKindOfClass:NSDictionary.class])
            return false;
        if (![message isKindOfClass:NSDictionary.class] ||
            ![message[@"question"] isEqual:pressed] ||
            ![message[@"entryContext"] isEqual:@{@"intent" : @"medical-literature"}])
            return false;
        NSSet *allowed = [NSSet setWithArray:@[
            @"question", @"entryContext", @"displayTimeZone", @"answerRequirements",
            @"temporalRequirements", @"previousConversation", @"priorDialogue",
            @"priorDialogueOmitted", @"evidence", @"coverage", @"conflicts"
        ]];
        if (![[NSSet setWithArray:message.allKeys] isSubsetOfSet:allowed])
            return false;
        for (NSString *key in @[
                 @"previousConversation", @"priorDialogue", @"evidence", @"coverage", @"conflicts"
             ]) {
            if (![message[key] isEqual:@[]])
                return false;
        }
        NSString *text = [[NSString alloc] initWithData:payload encoding:NSUTF8StringEncoding];
        if (!text)
            return false;
        NSData *json =
            [NSJSONSerialization dataWithJSONObject:@{@"role" : @"user", @"content" : text}
                                            options:0
                                              error:NULL];
        if (!json.length)
            return false;
        wire.assign(static_cast<const char *>(json.bytes), json.length);
        return true;
    }

    bool Live() const {
        return !retired_.load(std::memory_order_acquire) && surface_ &&
               !surface_->cancelled.load(std::memory_order_acquire) &&
               surface_->lifetime->current.load(std::memory_order_acquire);
    }

    bool CurrentRuntime(Runtime &runtime) const {
        auto current = RuntimeRegistration(runtime);
        return Live() && current && current->lifetime == surface_->lifetime;
    }

    bool Confirm(Runtime &runtime, Outcome outcome) {
        return CurrentRuntime(runtime) &&
               ConfirmCanonicalGraphReplay(publication_, runtime, outcome);
    }

    void ToRuntime(std::function<void(Runtime &, TypedComposerWorkerOperation &)> receive) {
        if (!Live())
            return;
        auto weak = weak_from_this();
        surface_->executor([weak, receive = std::move(receive)](Runtime &rt) {
            auto self = weak.lock();
            auto *surface = self ? self->surface_->surface : nil;
            auto *host = self ? self->surface_->host : nil;
            if (self && self->CurrentRuntime(rt) && surface && host &&
                RCTSurfaceStageIsRunning(surface.stage) &&
                [host.surfacePresenter surfaceForRootTag:surface.rootTag] == surface)
                receive(rt, *self);
        });
    }

    const std::shared_ptr<SurfaceDelivery> surface_;
    OrotComposerTypedNativeSubmission *const submission_;
    const std::string draft_;
    Selected *selection_ = nil; // RuntimeExecutor only.
    bool preparing_ = false;
    bool started_ = false;
    orot::litert::PublicLiteratureWorker worker_;
    std::optional<Pending> pending_;
    std::shared_ptr<SelectedGraphPublication> publication_;
    std::atomic_bool retired_{false};
};
