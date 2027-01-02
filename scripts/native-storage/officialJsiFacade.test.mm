#import <SQLCipher/SQLCipher.h>
#ifdef OROT_JSC_HOST
#include "JSCRuntime.h"
#else
#include <hermes/hermes.h>
#endif
#include "CanonicalStorage/CanonicalJsiFacade.hpp"
#include <cassert>
#include <cstdio>
#include <deque>

using namespace orot::storage;

class TestInvoker final : public facebook::react::CallInvoker {
  public:
    void invokeAsync(facebook::react::CallFunc &&func) noexcept override {
        std::lock_guard guard(lock_);
        queue_.push_back(std::move(func));
    }
    void invokeSync(facebook::react::CallFunc &&) override { assert(false); }
    void drain(jsi::Runtime &rt) {
        decltype(queue_) next;
        {
            std::lock_guard guard(lock_);
            next.swap(queue_);
        }
        for (auto &work : next)
            work(rt);
    }

  private:
    std::mutex lock_;
    std::deque<facebook::react::CallFunc> queue_;
};

static jsi::Value eval(jsi::Runtime &rt, const std::string &source) {
    return rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(source), "synthetic.js");
}

int main() {
#ifdef OROT_JSC_HOST
    auto runtime = facebook::jsc::makeJSCRuntime();
#else
    auto runtime = facebook::hermes::makeHermesRuntime(
        ::hermes::vm::RuntimeConfig::Builder().withMicrotaskQueue(true).build());
#endif
    auto &rt = *runtime;
    auto invoker = std::make_shared<TestInvoker>();
    auto queue = dispatch_queue_create("orot.synthetic", DISPATCH_QUEUE_SERIAL);
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    auto owner = std::make_shared<CanonicalConnectionOwner>(db);
    bool current = true;
    auto executor =
        std::make_shared<CanonicalJsiExecutor>(rt, invoker, [&] { return current; }, queue);
    auto close = [owner, queue] {
        owner->retire();
        dispatch_async(queue, ^{
          (void)owner->closeOnWorker();
        });
    };
    auto facade = std::make_shared<CanonicalJsiFacade>(owner, executor, close);
    rt.global().setProperty(rt, "db", facade->bind(rt));
    auto tick = [&] {
        dispatch_sync(queue, ^{
                      });
        invoker->drain(rt);
        rt.drainMicrotasks();
    };
    assert(eval(rt, "db.executeSync('CREATE TABLE records(v)').rows.length===0").getBool());
    eval(rt, "globalThis.result=null; globalThis.failure=null; db.execute('INSERT INTO records "
             "VALUES(?)',[9]).then(r=>result=r.rowsAffected,e=>failure=String(e));");
    tick();
    assert(eval(rt, "result===1 && failure===null").getBool());
    eval(rt, "globalThis.tx=null; db.beginOwnedTransaction().then(r=>tx=r,e=>failure=String(e));");
    tick();
    assert(eval(rt, "tx!==null").getBool());
    eval(rt, "globalThis.owned=null; tx.execute('INSERT INTO records "
             "VALUES(?)',[8]).then(r=>owned=r.rowsAffected,e=>failure=String(e));");
    tick();
    assert(eval(rt, "owned===1").getBool());
    eval(rt,
         "globalThis.settlement=null; tx.finish(true).then(r=>settlement=r,e=>failure=String(e));");
    tick();
    assert(eval(rt, "settlement.outcome==='committed' && settlement.controlCode===0").getBool());
    eval(rt, "tx.release(); globalThis.count=null; db.execute('SELECT count(*) AS total FROM "
             "records').then(r=>count=r.rows[0].total);");
    tick();
    assert(eval(rt, "count===2 && failure===null").getBool());
    eval(rt, "globalThis.closed=false; "
             "db.closeOwnedPhysical().then(()=>closed=true,e=>failure=String(e));");
    tick();
    assert(eval(rt, "closed && failure===null").getBool());
    assert(owner->physicallyClosed());
    current = false;
    std::puts("PASS real JSI runtime + official stock SQLCipher facade: sync, async worker, scoped "
              "commit receipt, close");
}
