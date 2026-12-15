import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/// Supplies one short-lived credential to the native downloader. Neither React nor the
/// provider settings store receives the credential or the authentication callback.
@MainActor
final class LocalMedGemmaHuggingFaceOAuth: NSObject, ASWebAuthenticationPresentationContextProviding {
    enum Failure: Error, Equatable { case unavailable, cancelled, invalidCallback, exchange }
    static let redirect = "com.orot.mobile.huggingface:/oauth/callback"
    private static let callbackScheme = "com.orot.mobile.huggingface"
    static let scope = "gated-repos"
    nonisolated static var configuredClientID: String? {
        guard let id = Bundle.main.object(forInfoDictionaryKey: "OrotMedGemmaHuggingFaceClientID") as? String,
              (8 ... 160).contains(id.utf8.count),
              id.utf8.allSatisfy({ (48 ... 57).contains($0) || (65 ... 90).contains($0) || (97 ... 122).contains($0) || $0 == 45 || $0 == 95 })
        else { return nil }
        return id
    }

    private let window: UIWindow
    private var browser: ASWebAuthenticationSession?
    private var exchange: Task<Void, Never>?
    private var finish: ((Result<String, Failure>) -> Void)?

    init(window: UIWindow) {
        self.window = window
    }

    func start(completion: @escaping (Result<String, Failure>) -> Void) {
        guard finish == nil, let clientID = Self.configuredClientID else { completion(.failure(.unavailable)); return }
        let state = Self.random()
        let verifier = Self.random()
        let digest = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        guard let authorization = Self.authorizationURL(clientID: clientID, state: state, challenge: digest)
        else { completion(.failure(.unavailable)); return }

        finish = completion
        let session = ASWebAuthenticationSession(url: authorization, callbackURLScheme: Self.callbackScheme) { [weak self] url, _ in
            Task { @MainActor [weak self] in
                guard let self, finish != nil else { return }
                browser = nil
                guard let url else { complete(.failure(.cancelled)); return }
                guard let code = Self.authorizationCode(url, state: state) else {
                    complete(.failure(.invalidCallback))
                    return
                }
                exchange = Task { @MainActor [weak self] in
                    do {
                        let token = try await Self.token(clientID: clientID, code: code, verifier: verifier)
                        self?.complete(.success(token))
                    } catch {
                        self?.complete(.failure(.exchange))
                    }
                }
            }
        }
        session.presentationContextProvider = self
        browser = session
        if !session.start() {
            complete(.failure(.unavailable))
        }
    }

    func presentationAnchor(for _: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window
    }

    func cancel() {
        finish = nil
        browser?.cancel()
        browser = nil
        exchange?.cancel()
        exchange = nil
    }

    private func complete(_ result: Result<String, Failure>) {
        let completion = finish
        cancel()
        completion?(result)
    }

    static func authorizationURL(clientID: String, state: String, challenge: String) -> URL? {
        var url = URLComponents(string: "https://huggingface.co/oauth/authorize")
        url?.queryItems = [
            .init(name: "client_id", value: clientID), .init(name: "response_type", value: "code"),
            .init(name: "redirect_uri", value: redirect), .init(name: "scope", value: scope),
            .init(name: "state", value: state), .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
        ]
        return url?.url
    }

    static func authorizationCode(_ url: URL, state: String) -> String? {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.fragment == nil, let items = parts.queryItems
        else { return nil }
        parts.query = nil
        guard parts.url?.absoluteString == redirect else { return nil }
        var values: [String: String] = [:]
        for item in items {
            guard let value = item.value, values.updateValue(value, forKey: item.name) == nil else { return nil }
        }
        guard values["state"] == state, values["error"] == nil,
              let code = values["code"], (1 ... 2048).contains(code.utf8.count)
        else { return nil }
        return code
    }

    private static func random() -> String {
        (UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "").lowercased()
    }

    private struct Token: Decodable {
        let access_token: String
        let token_type: String
    }

    private static func token(clientID: String, code: String, verifier: String) async throws -> String {
        guard let endpoint = URL(string: "https://huggingface.co/oauth/token") else { throw Failure.exchange }
        var form = URLComponents()
        form.queryItems = [
            .init(name: "grant_type", value: "authorization_code"), .init(name: "client_id", value: clientID),
            .init(name: "redirect_uri", value: redirect), .init(name: "code", value: code),
            .init(name: "code_verifier", value: verifier),
        ]
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url == endpoint
        else { throw Failure.exchange }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 16384 else { throw Failure.exchange }
            data.append(byte)
        }
        let token = try JSONDecoder().decode(Token.self, from: data)
        guard token.token_type.lowercased() == "bearer", (1 ... 4096).contains(token.access_token.utf8.count),
              token.access_token.utf8.allSatisfy({ (33 ... 126).contains($0) })
        else { throw Failure.exchange }
        return token.access_token
    }

    /// A token exchange must never forward the authorization code to a redirected origin.
    private final class NoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
        func urlSession(_: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
                        newRequest _: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void)
        {
            completionHandler(nil)
        }
    }
}

@MainActor
extension LocalMedGemmaSettingsControl {
    func release(_ work: Review) {
        work.schedule.removeWindowObserver()
        retirement.complete(work.context.binding)
    }

    func cancelAuthentication(_ id: UUID, recheck: Bool) {
        guard let (work, oauth) = authenticating, work.context.id == id else { return }
        authenticating = nil
        oauth.cancel()
        retirement.retire(binding: work.context.binding)
        release(work)
        if recheck {
            display(.recheck)
        }
    }

    func startDownload(_ work: Review) {
        guard LocalMedGemmaDownloadAdmission.current, retirement.owns(work.context.binding)
        else { release(work); return }
        let window = work.context.anchor.window
        let oauth = LocalMedGemmaHuggingFaceOAuth(window: window)
        // The system sheet may temporarily take key-window ownership. Detach,
        // device lock and competing bindings still revoke the same native owner.
        work.schedule.removeWindowObserver()
        authenticating = (work, oauth)
        presentation.setActionTitle(String(localized: "Cancel Hugging Face sign-in"))
        presentation.setStatus(String(localized: "Sign in to Hugging Face to download MedGemma 2."))
        oauth.start { [weak self] result in self?.completeSignIn(work, result: result) }
    }

    private func completeSignIn(_ work: Review, result: Result<String, LocalMedGemmaHuggingFaceOAuth.Failure>) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            let window = work.context.anchor.window
            // Safari can return the callback just before UIKit restores the key window.
            for _ in 0 ..< 20 {
                guard authenticating?.0.context.id == work.context.id, retirement.owns(work.context.binding)
                else { return }
                if isCurrent(window: window, scene: work.context.scene, root: work.context.root) {
                    break
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            guard authenticating?.0.context.id == work.context.id else { return }
            authenticating = nil
            guard retirement.owns(work.context.binding),
                  isCurrent(window: window, scene: work.context.scene, root: work.context.root)
            else { release(work); display(.recheck); return }
            switch result {
            case let .success(token):
                work.schedule.start(window: window, ttl: nil, onKeyLoss: { [weak self] in
                    self?.retire(work.context.id)
                }, onDeadline: {})
                accepted.startDownload(work) { notify in
                    try LocalMedGemmaArtifactTransfer.begin(
                        binding: work.context.binding, accessToken: token,
                        directory: LocalMedGemmaReceivedInventory.appDirectory(), notify: notify,
                    )
                }
                if accepted.active == nil, state == .noReceipt {
                    presentation.setActionTitle(String(localized: "Download model"))
                }
            case let .failure(error):
                release(work)
                display(.noReceipt)
                presentation.setStatus(error == .cancelled
                    ? String(localized: "Hugging Face sign-in cancelled.")
                    : String(localized: "Could not sign in to Hugging Face. Try again."))
            }
        }
    }
}
