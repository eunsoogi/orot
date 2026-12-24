// Runs with real SQLCipher and a simulated Keychain. Seed handles close before
// the tested startup begins.
static void verifyMarkerless(const std::filesystem::path &root) {
    for (const std::string scenario : {"eligible",
                                       "old-schema",
                                       "missing-settings",
                                       "wrong-key",
                                       "replace-key",
                                       "replace-file",
                                       "revoke",
                                       "revoke-after-offer",
                                       "in-flight",
                                       "closed-wal",
                                       "empty",
                                       "revoke-at-publication",
                                       "late-journal",
                                       "late-wal",
                                       "wrong-key-late-journal",
                                       "wrong-key-late-wal",
                                       "wrong-key-closed-wal",
                                       "invalid-existing-shm",
                                       "eligible-v21",
                                       "eligible-v22",
                                       "incomplete-v22",
                                       "eligible-v23",
                                       "newer-v24"}) {
        const auto folder = root / scenario;
        assert(std::filesystem::create_directory(folder));
        auto runtime = facebook::jsc::makeJSCRuntime();
        auto executor = std::make_shared<Executor>();
        auto generation = opsqlite::install(*runtime, executor, folder.c_str(), "");
        auto holder = std::make_shared<opsqlite::OrotLocalRuntimeHolder>(
            *runtime, executor, generation, folder.string());
        evaluate(*runtime, R"JS(
          var startup = {raw: __OPSQLiteProxy.open({name: 'orot-secure.db', encryptionKey: 'a'.repeat(64)})};
          startup.raw.executeSync('CREATE TABLE seed(value INTEGER)');
          startup.raw.executeSync('INSERT INTO seed VALUES(256)');
        )JS");
        if (scenario == "empty")
            evaluate(*runtime, "startup.raw.executeSync('DROP TABLE seed');");
        else if (scenario != "old-schema")
            prepareSchema(*runtime);
        // Later versions keep the Settings schema; each adds its own tables.
        if (scenario.ends_with("-v21") || scenario.ends_with("-v22") ||
            scenario.ends_with("-v23") || scenario.ends_with("-v24"))
            evaluate(*runtime, R"JS(
              startup.raw.executeSync('CREATE TABLE visit_preparations(id INTEGER)');
              startup.raw.executeSync('PRAGMA user_version = 21');
            )JS");
        if (scenario == "eligible-v22" || scenario.ends_with("-v23") || scenario.ends_with("-v24"))
            evaluate(*runtime, R"JS(
              for (const table of ['meal_entries', 'meal_photos', 'meal_photo_exclusions', 'custom_foods'])
                startup.raw.executeSync('CREATE TABLE ' + table + '(id INTEGER)');
            )JS");
        if (scenario.ends_with("-v22"))
            evaluate(*runtime, "startup.raw.executeSync('PRAGMA user_version = 22');");
        if (scenario.ends_with("-v23"))
            evaluate(*runtime, "startup.raw.executeSync('PRAGMA user_version = 23');");
        if (scenario.ends_with("-v24"))
            evaluate(*runtime, "startup.raw.executeSync('PRAGMA user_version = 24');");
        if (scenario != "missing-settings" && scenario != "empty") {
            evaluate(*runtime, R"JS(
              startup.raw.executeSync("CREATE TABLE settings_inference_grants(activation_id TEXT PRIMARY KEY, slot TEXT, domain TEXT, state TEXT, grant_json TEXT)");
              startup.raw.executeSync("CREATE UNIQUE INDEX settings_inference_active_slot ON settings_inference_grants(slot,domain) WHERE state='active'");
              startup.raw.executeSync("CREATE TABLE settings_joint_activation_receipts(activation_id TEXT PRIMARY KEY NOT NULL)");
            )JS");
        }
        if (scenario.ends_with("closed-wal"))
            evaluate(*runtime, "startup.raw.executeSync('PRAGMA journal_mode=WAL');");
        evaluate(*runtime, "startup.raw.close(); startup = null; var error = null;");
        const auto path = folder / "orot-secure.db";
        const auto originalTime = std::filesystem::last_write_time(path);
        const auto originalSize = std::filesystem::file_size(path);
        NSData *originalBytes = [NSData dataWithContentsOfFile:@(path.c_str())];
        assert(originalBytes);
        assert(!std::filesystem::exists(path.string() + "-wal"));
        assert(!std::filesystem::exists(path.string() + "-shm"));
        const int initialMarkerUpdates = markerUpdates;
        fixtureMarker = nil;
        markerlessOpenCount = 0;
        const bool wrongKey = scenario.starts_with("wrong-key");
        const bool lateJournal = scenario.ends_with("late-journal");
        const bool lateWal = scenario.ends_with("late-wal");
        const bool invalidExistingShm = scenario == "invalid-existing-shm";
        const auto shm = path.string() + "-shm";
        if (invalidExistingShm) {
            // An already present, stray SHM must stop admission before the pager opens.
            // The current key and complete schema are identical to the eligible control.
            std::ofstream invalid(shm, std::ios::binary);
            invalid.put(1);
            assert(invalid.good());
        }
        const int expectedOpens = scenario == "revoke" || invalidExistingShm ? 0 : 1;
        fixtureKey = wrongKey ? 'b' : 'a';
        insertSidecarAtOpen = lateJournal ? "-journal" : lateWal ? "-wal" : nullptr;
        OrotSetCanonicalStartupProtected(true);
        OrotInstallCanonicalDatabaseFactory(*runtime, holder);
        evaluate(*runtime, R"JS(
          __orotOpenReadyDatabase().then(value => startup = value, reason => error = reason);
        )JS");
        assert(executor->queued.size() == 1);
        if (scenario == "in-flight") {
            evaluate(*runtime, R"JS(
              var duplicateRejected = false;
              try { __orotOpenReadyDatabase(); } catch (e) { duplicateRejected = true; }
            )JS");
            assert(runtime->global().getProperty(*runtime, "duplicateRejected").getBool());
        }
        if (scenario == "revoke") {
            OrotSetCanonicalStartupProtected(false);
            OrotSetCanonicalStartupProtected(true);
        }
        executor->drain(*runtime);
        assert(!holder->canonicalOwner());
        assert(markerUpdates == initialMarkerUpdates && !fixtureMarker);
        assert(markerlessOpenCount == expectedOpens);
        assert(std::filesystem::file_size(path) == originalSize);
        assert(std::filesystem::last_write_time(path) == originalTime);
        assert([originalBytes isEqualToData:[NSData dataWithContentsOfFile:@(path.c_str())]]);
        const auto wal = path.string() + "-wal";
        assert(std::filesystem::exists(wal) == lateWal);
        if (lateWal)
            assert(std::filesystem::file_size(wal) == 1 && std::ifstream(wal).get() == 1);
        assert(std::filesystem::exists(shm) == invalidExistingShm);
        const auto journal = path.string() + "-journal";
        assert(std::filesystem::exists(journal) == lateJournal);
        if (lateJournal)
            assert(std::filesystem::file_size(journal) == 1 && std::ifstream(journal).get() == 1);
        if (wrongKey || lateJournal || lateWal || invalidExistingShm || scenario == "revoke") {
            assert(runtime->global().getProperty(*runtime, "startup").isNull());
            // An initial pathname refusal hands back no facade before SQLite
            // is opened. In-flight failures reject the native request instead.
            const auto error = runtime->global().getProperty(*runtime, "error");
            assert(invalidExistingShm ? error.isNull() : error.isString());
            executor->drain(*runtime);
            assert(markerlessOpenCount == expectedOpens);
            assert(!holder->canonicalOwner());
            assert([originalBytes isEqualToData:[NSData dataWithContentsOfFile:@(path.c_str())]]);
            if (lateJournal || lateWal) {
                const auto &sidecar = lateJournal ? journal : wal;
                assert(std::filesystem::file_size(sidecar) == 1 &&
                       std::ifstream(sidecar).get() == 1);
            }
            if (invalidExistingShm)
                assert(std::filesystem::file_size(shm) == 1 && std::ifstream(shm).get() == 1);
        } else {
            assert(runtime->global().getProperty(*runtime, "startup").isObject());
            if (scenario == "closed-wal" || scenario == "empty") {
                // Exercise the original handle after the protected preflight.
                // Ordinary startup owns SQLite's WAL discovery and setup.
                evaluate(*runtime,
                         "startup.raw.executeSync('SELECT count(*) FROM sqlite_schema');");
            }
            if (scenario == "replace-key")
                fixtureKey = 'b';
            if (scenario == "replace-file") {
                const auto moved = folder / "prior.db";
                std::filesystem::rename(path, moved);
                std::filesystem::copy_file(moved, path);
            }
            if (scenario == "revoke-after-offer") {
                OrotSetCanonicalStartupProtected(false);
                OrotSetCanonicalStartupProtected(true);
            }
            revokeAtPublication = scenario == "revoke-at-publication";
            evaluate(*runtime, "var finishedMarkerless = startup.publish();");
            const bool refused = scenario == "replace-key" || scenario == "replace-file" ||
                                 scenario == "revoke-after-offer" ||
                                 scenario == "revoke-at-publication";
            assert(!revokeAtPublication);
            const bool eligible = scenario == "eligible" || scenario == "in-flight" ||
                                  scenario == "eligible-v21" || scenario == "eligible-v22" ||
                                  scenario == "eligible-v23";
            assert(runtime->global().getProperty(*runtime, "finishedMarkerless").getBool() ==
                   !refused);
            assert(static_cast<bool>(holder->canonicalOwner()) == eligible);
            if (eligible) {
                const auto owner = holder->canonicalOwner();
                OrotSetCanonicalStartupProtected(false);
                assert(!owner->withProtectedReadFence([](sqlite3 *) {
                    assert(false);
                    return true;
                }));
                OrotSetCanonicalStartupProtected(true);
                assert(owner->withProtectedReadFence([](sqlite3 *) { return true; }));
                assert(!owner->withProtectedReadFence([](sqlite3 *) {
                    OrotSetCanonicalStartupProtected(false);
                    OrotSetCanonicalStartupProtected(true);
                    return true;
                }));
            }
            evaluate(*runtime, "startup.raw.close();");
        }
        assert(markerUpdates == initialMarkerUpdates && !fixtureMarker);
        fixtureKey = 'a';
        fixtureMarker = @"ready";
        OrotSetCanonicalStartupProtected(false);
    }
    std::cout << "PASS: 23 markerless startup admission scenarios" << std::endl;
}
