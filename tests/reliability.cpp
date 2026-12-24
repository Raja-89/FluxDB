#include "../src/store.hpp"
#include <functional>

namespace {
void require(bool ok, const string &message) {
    if (!ok)
        throw runtime_error(message);
}
template <typename F> void rejected(F action) {
    try {
        action();
    } catch (const exception &) {
        return;
    }
    throw runtime_error("expected rejection");
}
string readFile(const fs::path &name) {
    ifstream in(name, ios::binary);
    require(bool(in), "cannot read " + name.string());
    return string(istreambuf_iterator<char>(in), {});
}
void writeFile(const fs::path &path, const string &bytes) {
    ofstream out(path, ios::binary);
    out << bytes;
    out.close();
    require(bool(out), "cannot write test fixture");
}
struct Sandbox {
    fs::path original = fs::current_path();
    fs::path path;
    Sandbox() {
        char name[] = "/tmp/flux-reliability-XXXXXX";
        if (!mkdtemp(name))
            throw runtime_error("cannot create fixture");
        path = name;
        fs::current_path(path);
    }
    ~Sandbox() {
        fs::current_path(original);
        fs::remove_all(path);
    }
};
string mutation(string key, string value, long long deadline = 0) {
    string data;
    record(data, key, value, deadline);
    return data;
}
void wal() {
    Sandbox sandbox;
    vector<string> frames;
    string all, identity;
    {
        Store db;
        identity = db.journal.identity;
        for (string key : {"a", "b", "c"}) {
            require(db.execute({"SET", key, "42"}) == ok, "SET failed");
            auto bytes = readFile("flux.wal");
            frames.push_back(bytes.substr(all.size()));
            all = bytes;
        }
    }
    auto refuse = [](const string &bytes) {
        writeFile("flux.wal", bytes);
        rejected([] { Store db; });
        require(readFile("flux.wal") == bytes, "startup modified corrupt WAL");
    };
    // Change each byte of each header independently, including its delimiter.
    size_t base = 0, headers = 0;
    for (auto &f : frames) {
        for (size_t i = 0; i <= f.find('\n'); ++i) {
            ++headers;
            auto damaged = all;
            auto &c = damaged[base + i];
            c = (c == '9' ? '8' : '9');
            refuse(damaged);
        }
        base += f.size();
    }
    refuse(frames[0] + frames[2]);
    refuse(frames[0] + frames[0]);
    auto corrupted = all;
    corrupted.back() ^= 1;
    refuse(corrupted);
    // Simulate a process disappearing at every byte of the final append.
    const string prior = frames[0] + frames[1];
    for (size_t i = 0; i < frames[2].size(); ++i) {
        writeFile("flux.wal", prior + frames[2].substr(0, i));
        Store db;
        require(db.execute({"GET", "a"}) == bulk("42") && db.execute({"GET", "b"}) == bulk("42") &&
                    db.execute({"GET", "c"}) == nil,
                "torn append altered committed data");
        require(readFile("flux.wal") == prior, "unexpected truncation boundary");
    }
    writeFile("flux.wal", all);
    {
        Store db;
        require(db.execute({"GET", "c"}) == bulk("42"), "complete append lost");
    }
    for (auto path : {"flux.snap", "flux.wal", "flux.meta"}) {
        auto saved = readFile(path);
        fs::remove(path);
        rejected([] { Store db; });
        require(!fs::exists(path), "missing file silently recreated");
        writeFile(path, saved);
    }
    auto meta = readFile("flux.meta");
    auto broken = meta;
    broken.at(10) ^= 1;
    writeFile("flux.meta", broken);
    rejected([] { Store db; });
    writeFile("flux.meta", meta);
    setenv("EXPECTED_DB_ID", "wrong", 1);
    rejected([] { Store db; });
    setenv("EXPECTED_DB_ID", identity.c_str(), 1);
    {
        Store db;
        require(db.journal.identity == identity, "identity changed");
    }
    unsetenv("EXPECTED_DB_ID");
    auto oldSnap = readFile("flux.snap");
    {
        Store db;
        db.save();
    }
    auto latest = readFile("flux.snap");
    writeFile("flux.snap", oldSnap);
    rejected([] { Store db; });
    writeFile("flux.snap", latest);
    refuse(all);
    refuse(frame(mutation("a", "b"), newIdentity(), 2, 1));
    writeFile("flux.wal", "");
    // Simulate a crash after snapshot publication and WAL sync, before metadata rename.
    writeFile("flux.meta", meta);
    {
        Store db;
        require(db.journal.generation == 2 && db.execute({"GET", "c"}) == bulk("42"),
                "rotation recovery failed");
    }
    cout << "WAL: all " << headers << " header byte changes rejected, " << frames.back().size()
         << " incomplete final record boundaries recovered\n";
}
void legacy() {
    Sandbox sandbox;
    auto v1 = [](const string &s) {
        return to_string(s.size()) + " " + to_string(checksum(s)) + "\n" + s;
    };
    string wal = v1(mutation("x", "aa")) + v1(mutation("y", "bb")) + v1(mutation("z", "cc"));
    auto damaged = wal;
    damaged[v1(mutation("x", "aa")).size()] = '9';
    writeFile("flux.wal", damaged);
    rejected([] { Store db; });
    require(readFile("flux.wal") == damaged && !fs::exists("flux.meta"),
            "legacy damaged file changed");
    writeFile("flux.wal", wal);
    writeFile("flux.snap", v1(mutation("before", "snapshot")));
    for (int i = 0; i < 2; i++) {
        Store db;
        require(db.execute({"GET", "before"}) == bulk("snapshot") &&
                    db.execute({"GET", "x"}) == bulk("aa") &&
                    db.execute({"GET", "y"}) == bulk("bb") &&
                    db.execute({"GET", "z"}) == bulk("cc"),
                "legacy state lost");
    }
    cout << "Legacy snapshot + WAL migrated and reopened\n";
}
string body(const string &epoch, long long rev, string kind, string payload) {
    string data;
    field(data, epoch);
    field(data, to_string(rev));
    field(data, kind);
    data += payload;
    string out;
    field(out, to_string(checksum(data)));
    return out + data;
}
string delta(string epoch, int from, int to, const Args &changes) {
    string payload;
    field(payload, to_string(from));
    for (auto &change : changes)
        field(payload, change);
    return body(epoch, to, "delta", payload);
}
void replication() {
    Sandbox sandbox;
    Store db;
    auto consume = [&](const string &data) { db.receive(data, true); };
    consume(body("A", 1, "full", mutation("key", "1") + mutation("ttl", "x", millis() + 60000)));
    auto update = delta("A", 1, 3, {mutation("key", "2"), mutation("key", "3")});
    consume(update);
    consume(update);
    auto preserve = [&](const string &data) {
        auto beat = db.heartbeat.load();
        rejected([&] { consume(data); });
        require(db.offset == 3 && db.heartbeat == beat && db.sourceEpoch == "A" &&
                    db.execute({"GET", "key"}) == bulk("3") &&
                    db.execute({"GET", "ttl"}) == bulk("x") && db.execute({"GET", "extra"}) == nil,
                "invalid batch changed published state");
    };
    preserve(delta("A", 0, 1, {mutation("key", "1")}));
    preserve(delta("B", 3, 4, {mutation("key", "bad")}));
    preserve(delta("A", 4, 5, {mutation("key", "gap")}));
    preserve(delta("A", 3, 5, {mutation("key", "short")}));
    preserve(body("A", 2, "full", mutation("key", "old")));
    preserve(body("A", 4, "full", mutation("key", "bad") + "9:short"));
    preserve(delta("A", 3, 5, {mutation("extra", "invalid"), mutation("key", "bad") + "9:short"}));
    auto damaged = delta("A", 3, 4, {mutation("key", "ok")});
    damaged.back() ^= 1;
    preserve(damaged);
    consume(delta("A", 3, 4, {mutation("ttl", "", -1) + mutation("key", "4")}));
    require(db.execute({"GET", "ttl"}) == nil && db.execute({"GET", "key"}) == bulk("4"),
            "delta did not commit");
    consume(body("B", 0, "full", mutation("new", "state")));
    rejected([&] { consume(body("A", 9, "full", mutation("key", "stale"))); });
    require(db.offset == 0 && db.execute({"GET", "new"}) == bulk("state") &&
                db.execute({"GET", "key"}) == nil,
            "retired epoch accepted");
    cout << "Checked full and incremental replica publication, gaps, duplicates and epochs\n";
}
} // namespace
int main() try {
    unsetenv("PRIMARY");
    unsetenv("EXPECTED_DB_ID");
    setenv("MAX_BYTES", "16777216", 1);
    setenv("SHARDS", "4", 1);
    wal();
    legacy();
    replication();
} catch (const exception &e) {
    cerr << e.what() << '\n';
    return 1;
}
