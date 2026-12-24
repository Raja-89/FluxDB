#pragma once
#include "journal.hpp"
#include <optional>
#include <unordered_set>
struct Shard {
    mutex guard;
    list<string> lru;
    using Timers = multimap<long long, string>;
    Timers timers;
    struct Entry {
        string value;
        list<string>::iterator position;
        optional<Timers::iterator> timer;
    };
    unordered_map<string, Entry> rows;
    size_t bytes = 0;
    // The mutex never moves. List and map iterators into nodes survive container
    // swaps.
    void publish(Shard &staged) noexcept {
        rows.swap(staged.rows);
        lru.swap(staged.lru);
        timers.swap(staged.timers);
        swap(bytes, staged.bytes);
    }
    void copyInto(Shard &target) {
        for (auto p = lru.rbegin(); p != lru.rend(); ++p) {
            auto &e = rows.at(*p);
            target.put(*p, e.value, deadline(e));
        }
    }
    static size_t cost(const string &k, const string &v) { return 256 + 3 * k.size() + v.size(); }
    void erase(const string &key) {
        auto it = rows.find(key);
        if (it == rows.end())
            return;
        auto &e = it->second;
        bytes -= cost(it->first, e.value);
        if (e.timer)
            timers.erase(*e.timer);
        lru.erase(e.position);
        rows.erase(it);
    }
    void put(const string &key, const string &value, long long deadline) {
        erase(key);
        if (deadline < 0)
            return;
        lru.push_front(key);
        rows.emplace(key, Entry{value, lru.begin(),
                                deadline ? optional(timers.emplace(deadline, key)) : nullopt});
        bytes += cost(key, value);
    }
    void expire(long long now) {
        while (!timers.empty() && timers.begin()->first <= now) {
            erase(timers.begin()->second);
            ++metrics.expired;
        }
    }
    long long deadline(const Entry &e) { return e.timer ? (*e.timer)->first : 0; }
};
inline void record(string &data, const string &k, const string &v, long long deadline) {
    field(data, k);
    field(data, v);
    field(data, to_string(deadline));
}
struct Store {
    Journal journal;
    string upstream = env("PRIMARY");
    const bool demo = env("FLUX_PLAYGROUND") == "1";
    vector<Shard> shards = vector<Shard>(lengthNumber(env("SHARDS", "16"), 1, 1024));
    size_t budget =
        lengthNumber(env("MAX_BYTES", "67108864"), 512LL * static_cast<long long>(shards.size())) /
        shards.size();
    atomic<long long> ops{0}, hits{0}, misses{0}, evictions{0}, heartbeat{0}, offset{0}, lag{0};
    string epoch = newIdentity();
    mutex receiver;
    string sourceEpoch;
    unordered_set<string> retired;
    Shard &shard(const string &key) { return shards[hash<string>{}(key) % shards.size()]; }
    auto freeze() {
        vector<unique_lock<mutex>> locks;
        locks.reserve(shards.size());
        for (auto &s : shards)
            locks.emplace_back(s.guard);
        return locks;
    }
    void apply(string_view data) {
        while (!data.empty()) {
            string key(take(data)), value(take(data));
            auto deadline = number(take(data), -1);
            shard(key).put(key, value, deadline);
        }
    }
    Store() {
        if (!upstream.empty())
            return; // replicas bootstrap from a fresh primary image
        journal.recover([&](auto &data) { apply(data); }, [&] { return image(); },
                        [&] {
                            for (auto &s : shards) {
                                s.expire(millis());
                                if (s.bytes > budget)
                                    throw runtime_error("recovered shard exceeds memory budget");
                            }
                        });
    }
    string image(size_t maximum = SIZE_MAX) {
        string data;
        for (auto &s : shards) {
            s.expire(millis());
            for (auto it = s.lru.rbegin(); it != s.lru.rend(); ++it) {
                auto &e = s.rows.at(*it);
                record(data, *it, e.value, s.deadline(e));
                if (data.size() > maximum)
                    throw length_error("replication buffer");
            }
        }
        return data;
    }
    void save() {
        auto locks = freeze();
        journal.checkpoint(image());
    }
    // V2 deltas carry the starting revision and one field per committed mutation.
    // Keep the original SYNC representation for inspection by existing clients.
    string envelope(const string &body, bool v2) {
        if (limits.replica && body.size() + 32 > limits.replica)
            return "-ERR replica buffer limit\r\n";
        if (!v2)
            return bulk(body);
        string out;
        field(out, to_string(checksum(body)));
        out += body;
        return bulk(out);
    }
    string changes(const string &token, long long from, bool v2 = false) {
        string out;
        {
            lock_guard lock(journal.guard);
            auto end = journal.revision;
            if (token == epoch && from <= end && end - from <= (long long)journal.recent.size()) {
                field(out, epoch);
                field(out, to_string(end));
                field(out, "delta");
                if (v2)
                    field(out, to_string(from));
                for (auto i = journal.recent.size() - static_cast<size_t>(end - from);
                     i < journal.recent.size(); ++i)
                    if (v2)
                        field(out, journal.recent[i]);
                    else
                        out += journal.recent[i];
                return envelope(out, v2);
            }
        }
        auto locks = freeze();
        field(out, epoch);
        field(out, to_string(journal.revision));
        field(out, "full");
        try {
            out += image(limits.replica ? limits.replica : SIZE_MAX);
        } catch (const length_error &) {
            return "-ERR replica buffer limit\r\n";
        }
        return envelope(out, v2);
    }
    string receive(string_view data, bool v2 = false) {
        lock_guard singleReceiver(receiver);
        if (v2) {
            auto expected = number(take(data), 0, UINT32_MAX);
            if (checksum(data) != expected)
                throw runtime_error("sync checksum mismatch");
        }
        string token(take(data));
        auto rev = number(take(data));
        auto kind = take(data);
        bool full = kind == "full";
        if ((!full && kind != "delta") || token.empty() || token == "-" || retired.contains(token))
            throw runtime_error("invalid sync epoch or kind");
        const auto current = offset.load();
        if (token == sourceEpoch && rev < current)
            throw runtime_error("stale sync revision");
        vector<string_view> groups;
        if (full) {
            groups.push_back(data);
        } else {
            if (token != sourceEpoch)
                throw runtime_error("delta epoch mismatch");
            if (v2) {
                auto base = number(take(data));
                if (rev == current && base < current)
                    return token; // replay, never advance freshness
                if (base != current || rev - base > 16384)
                    throw runtime_error("delta base mismatch");
                while (!data.empty()) {
                    auto group = take(data);
                    if (group.empty() || groups.size() >= 16384)
                        throw runtime_error("invalid change group");
                    groups.push_back(group);
                }
                if (static_cast<long long>(groups.size()) != rev - base)
                    throw runtime_error("delta count mismatch");
            } else {
                // An unframed compatibility delta can represent only one revision.
                if (rev == current && !data.empty())
                    return token;
                if (rev - current != (data.empty() ? 0 : 1))
                    throw runtime_error("non-contiguous delta");
                if (!data.empty())
                    groups.push_back(data);
            }
        }
        if (!groups.empty()) {
            vector<Shard> staged(shards.size());
            vector<bool> touched(shards.size(), full);
            // A full image can be decoded without blocking readers. For deltas,
            // copy only the affected shards while holding a consistent view.
            vector<unique_lock<mutex>> locks;
            if (!full)
                locks = freeze();
            for (auto bytes : groups) {
                while (!bytes.empty()) {
                    string k(take(bytes)), v(take(bytes));
                    auto deadline = number(take(bytes), -1);
                    size_t i = hash<string>{}(k) % shards.size();
                    if (!touched[i]) {
                        shards[i].copyInto(staged[i]);
                        touched[i] = true;
                    }
                    if (full && (deadline < 0 || staged[i].rows.contains(k)))
                        throw runtime_error("invalid snapshot row");
                    staged[i].put(k, v, deadline);
                }
            }
            auto now = millis();
            for (auto &s : staged) {
                s.expire(now);
                if (s.bytes > budget)
                    throw runtime_error("replica capacity exceeded");
            }
            if (full)
                locks = freeze();
            string next = token;
            if (!sourceEpoch.empty() && sourceEpoch != token)
                retired.insert(sourceEpoch);
            for (size_t i = 0; i < shards.size(); ++i)
                if (touched[i])
                    shards[i].publish(staged[i]);
            sourceEpoch.swap(next);
            offset = rev;
            heartbeat = millis();
        } else
            heartbeat = millis();
        return token;
    }
    string info() {
        // Keep a replica's row totals and revision on the same published image.
        unique_lock publication(receiver, defer_lock);
        if (!upstream.empty())
            publication.lock();
        size_t keys = 0, bytes = 0;
        for (auto &s : shards) {
            lock_guard lock(s.guard);
            s.expire(millis());
            keys += s.rows.size();
            bytes += s.bytes;
        }
        lock_guard lock(journal.guard);
        ostringstream out;
        out << "{\"role\":\"" << (upstream.empty() ? "primary" : "replica") << "\",\"db_id\":\""
            << (upstream.empty() ? journal.identity : "") << "\",\"keys\":" << keys
            << ",\"bytes\":" << bytes << ",\"limit\":" << budget * shards.size()
            << ",\"commands\":" << ops << ",\"hits\":" << hits << ",\"misses\":" << misses
            << ",\"evictions\":" << evictions
            << ",\"offset\":" << (upstream.empty() ? journal.revision : offset.load())
            << ",\"lag_ops\":" << lag
            << ",\"heartbeat_ms\":" << (heartbeat ? millis() - heartbeat : -1);
        metrics.append(out);
        out << "}";
        return bulk(out.str());
    }
    string execute(const Args &a) {
        if (a.empty())
            return "";
        auto cmd = upper(a[0]);
        auto n = a.size();
        if (cmd == "GET")
            ++metrics.gets;
        if (cmd == "SET")
            ++metrics.sets;
        if (n >= 2 && cmd != "SYNC" && a[1].size() > limits.key)
            return "-ERR key limit\r\n";
        if (cmd == "SET" && n >= 3 && a[2].size() > limits.value)
            return "-ERR value limit\r\n";
        if (cmd == "PING" && n == 1)
            return "+PONG\r\n";
        if (cmd == "INFO" && n == 1)
            return info();
        if (cmd == "SYNC" && (n == 3 || (n == 4 && a[3] == "V2")) && upstream.empty())
            return changes(a[1], number(a[2]), n == 4);
        if (cmd == "SAVE" && n == 1 && upstream.empty()) {
            save();
            return ok;
        }
        // Only the isolated demo primary enables these two bounded operations.
        if (demo && upstream.empty() && n == 2 && cmd == "DEMO_SHARD")
            return integer(static_cast<long long>(hash<string>{}(a[1]) % shards.size()));
        bool demoIncrement = demo && n == 2 && cmd == "DEMO_INCR";
        if (demoIncrement)
            cmd = "INCR";
        bool read = cmd == "GET" || cmd == "EXISTS" || cmd == "TTL";
        if (!(n == 2 && (read || cmd == "DEL" || cmd == "INCR")) &&
            !(cmd == "SET" && (n == 3 || (n == 5 && upper(a[3]) == "EX"))))
            return "-ERR unknown command or wrong arguments\r\n";
        if (!upstream.empty()) {
            if (!read)
                return "-READONLY replica\r\n";
            if (!heartbeat || millis() - heartbeat > 5000)
                return "-ERR upstream unavailable\r\n";
        }
        ++ops;
        auto &key = a[1];
        auto &s = shard(key);
        lock_guard lock(s.guard);
        auto now = millis();
        s.expire(now);
        auto it = s.rows.find(key);
        bool found = it != s.rows.end();
        auto deadline = found ? s.deadline(it->second) : 0;
        if (read) {
            if (found) {
                ++hits;
                s.lru.splice(s.lru.begin(), s.lru, it->second.position);
            } else
                ++misses;
            if (cmd == "EXISTS")
                return integer(found);
            if (cmd == "TTL")
                return integer(!found ? -2 : deadline ? (deadline - now) / 1000 : -1);
            return found ? bulk(it->second.value) : nil;
        }
        string change, value, reply = ok;
        if (cmd == "DEL") {
            if (!found)
                return integer(0);
            record(change, key, "", -1);
            journal.commit(change);
            s.erase(key);
            return integer(1);
        }
        if (cmd == "INCR") {
            auto x = found ? number(it->second.value, INT64_MIN, INT64_MAX - 1) : 0;
            // Keep ordinary INCR unchanged. Set expiry atomically on first creation.
            if (demoIncrement && !found)
                deadline = now + 120000;
            value = to_string(x + 1);
            reply = integer(x + 1);
        } else {
            value = a[2];
            deadline = n == 5 ? now + 1000 * number(a[4], 1, (INT64_MAX - now) / 1000) : 0;
        }
        if (value.size() > limits.value)
            return "-ERR value limit\r\n";
        size_t cost = s.cost(key, value);
        if (cost > budget)
            return "-ERR exceeds shard capacity\r\n";
        size_t projected = s.bytes + cost - (found ? s.cost(key, it->second.value) : 0);
        Args victims;
        for (auto p = s.lru.rbegin(); projected > budget && p != s.lru.rend(); ++p) {
            if (*p == key)
                continue;
            projected -= s.cost(*p, s.rows.at(*p).value);
            victims.push_back(*p);
            record(change, *p, "", -1);
        }
        record(change, key, value, deadline);
        journal.commit(change);
        for (auto &v : victims)
            s.erase(v);
        evictions += static_cast<long long>(victims.size());
        s.put(key, value, deadline);
        return reply;
    }
};
