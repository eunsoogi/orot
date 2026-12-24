import Foundation

extension RealtimeVoiceCall {
    /// Clear the background allowance before tearing down the system call or releasing audio.
    func endSystemCall() {
        systemCallActive = false; systemCallPending = false
        // The mute receipt says it for a call that stays. While inactive, this event alone reads as a lost owner.
        if let id, !keepsMutedConnection() {
            emit("VoiceRealtimeSystemCall", ["callId": id, "active": false])
        }
        if let owner = systemCallOwner {
            systemCall?.end(owner: owner)
        }
        systemCallOwner = nil
    }

    func stop(_ identifier: String, graceful: Bool = false,
              retireMailbox: (() -> Void)? = nil, observedClose: (([String: Any]?) -> Void)? = nil) throws
    {
        guard id == identifier else { return }
        let eligible = graceful && (ready || paused) && liveIsCurrent() ? liveSessionID : nil
        let finalSession: String? = eligible.flatMap { session in
            guard managedResponsesTransport else { return session }
            return !paused && observedClose != nil && foreground() && socket.prepareManagedCaptionClose(sessionID: session) ? session : nil
        }
        // The receipt outlives this owner, so every kind of ending can still save what was received.
        observedCaptions.close(liveSessionID.flatMap { session in
            liveSocketEpoch.map { LiveObservedCaptionBuffer.Owner(call: identifier, session: session, epoch: $0) }
        })
        let captions = observedCaptions.closed
        if observedClose != nil {
            VoiceSystemCallLifecycle.report(finalSession == nil ? .captionCloseIneligible : .captionCloseEligible)
        }
        liveSessionID = nil
        ready = false; audioStarting = false; paused = false; liveSocketEpoch = nil; liveStartID = nil; liveUnmuteID = nil; liveExpiresAt = nil
        liveExpiryTimer?.invalidate(); liveExpiryTimer = nil; captureEpoch = UUID(); lifecycleEpoch = UUID(); pending = nil; timer?.invalidate(); timer = nil
        cancelTools(); tools.enabled = false
        retireManagedResponses()
        retireMailbox?()
        managedResponsesTransport = false
        if finalSession == nil {
            socket.close()
        }
        connectedDuration.markStopped(identifier)
        audio.stop(); endSystemCall()
        let callback = opening; opening = nil
        // Let the bridge observe that this owner is cleared before rejecting its open.
        // If release fails, the retained owner remains available for an explicit stop retry.
        defer { callback?(.failure(Failure.stopped)) }
        do {
            if let token {
                try ownership.release(token); self.token = nil
            }
        } catch {
            if finalSession != nil {
                socket.close()
            }
            throw error
        }
        if let finalSession {
            if let observedClose {
                socket.finishObservedLive(sessionID: finalSession, late: { captions?.append($0) }) { acknowledged in
                    VoiceSystemCallLifecycle.report(acknowledged ? .captionTerminalAcknowledged : .captionTerminalUnconfirmed)
                    let caption = captions?.take()
                    // Presence is a bounded bit, never a caption count or a source identity.
                    VoiceSystemCallLifecycle.report(caption == nil ? .captionBufferUnavailable : .captionBufferPresent)
                    observedClose(caption)
                }
            } else {
                socket.finishLive(sessionID: finalSession)
            }
        } else {
            observedClose?(captions?.take())
        }
        id = nil; item = nil; response = nil; ignoredResponses.removeAll(); awaitingInputCommit = false
    }
}
