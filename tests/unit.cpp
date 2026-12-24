#include "../src/store.hpp"
#define CHECK(x)                                                                                   \
    do {                                                                                           \
        if (!(x))                                                                                  \
            throw runtime_error(#x);                                                               \
    } while (false)
int main() {
    string value("hi\0\n", 4);
    string frame = "*3\r\n" + bulk("SET") + bulk("k") + bulk(value);
    size_t n = 0;
    for (size_t i = 0; i < frame.size(); ++i) {
        Args a;
        CHECK(!parse(string_view(frame).substr(0, i), a, n));
    }
    Args a;
    CHECK(parse(frame + "PING\n", a, n) && n == frame.size() && a.at(2) == value);
    a.clear();
    CHECK(parse("SET name \"Raja R\"\n", a, n) && a.at(2) == "Raja R");
    Shard s;
    s.put("a", "b", 10);
    s.put("a", "c", 20);
    s.expire(10);
    CHECK(s.rows.at("a").value == "c");
    s.expire(20);
    CHECK(!s.bytes && s.rows.empty() && s.timers.empty());
    char name[] = "/tmp/flux-tests-XXXXXX";
    CHECK(mkdtemp(name));
    fs::current_path(name);
    unsetenv("EXPECTED_DB_ID");
    unsetenv("PRIMARY");
    setenv("SHARDS", "1", 1);
    setenv("MAX_BYTES", "530", 1);
    {
        Store store;
        CHECK(store.execute({"SET", "a", "1"}) == ok);
        CHECK(store.execute({"SET", "b", "2"}) == ok);
        CHECK(store.execute({"GET", "a"}) == bulk("1"));
        CHECK(store.execute({"SET", "c", "3"}) == ok);
        CHECK(store.execute({"GET", "b"}) == nil && store.evictions == 1);
        store.save();
        CHECK(store.execute({"INCR", "a"}) == integer(2));
        CHECK(store.execute({"SET", "d", string(800, 'x')}).starts_with("-ERR"));
    }
    {
        Store store;
        CHECK(store.execute({"GET", "a"}) == bulk("2"));
        CHECK(store.execute({"GET", "b"}) == nil);
        CHECK(store.execute({"GET", "c"}) == bulk("3"));
    }
    fs::current_path("/tmp");
    fs::remove_all(name);
}
