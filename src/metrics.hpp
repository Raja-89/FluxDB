#pragma once
#include "common.hpp"
#include <array>

inline long long monotime() {
    return chrono::duration_cast<chrono::milliseconds>(
               chrono::steady_clock::now().time_since_epoch())
        .count();
}
inline int setting(const char *name, int fallback, int low = 1, int high = INT32_MAX) {
    try {
        return static_cast<int>(number(env(name, to_string(fallback)), low, high));
    } catch (const invalid_argument &) {
        throw invalid_argument(string("invalid setting: ") + name);
    }
}
inline size_t byteSetting(const char *name, size_t fallback, size_t low, size_t high = INT32_MAX) {
    // All upper bounds are at most INT32_MAX, including the validated
    // MAX_REQUEST.
    return static_cast<size_t>(
        setting(name, static_cast<int>(fallback), static_cast<int>(low), static_cast<int>(high)));
}
struct Limits {
    size_t request = maxFrame, key = maxFrame, value = maxFrame, input = maxFrame,
           output = 2 * maxFrame, pipeline = 256, replica = 0;
    int idle = 300, read = 30, write = 30;
    bool histogram = true;
    void load() {
        request = byteSetting("MAX_REQUEST", maxFrame, 64, maxFrame);
        key = byteSetting("MAX_KEY", request, 1, request);
        value = byteSetting("MAX_VALUE", request, 1, request);
        input = byteSetting("MAX_INPUT", request, request, 16 * maxFrame);
        output = byteSetting("MAX_OUTPUT", 2 * maxFrame, 4096, 64 * maxFrame);
        pipeline = byteSetting("MAX_PIPELINE", 256, 1, 65536);
        replica = byteSetting("MAX_REPLICA_BUFFER", 0, 0);
        idle = setting("IDLE_SEC", 300, 1, 86400);
        read = setting("READ_SEC", 30, 1, 86400);
        write = setting("WRITE_SEC", 30, 1, 86400);
        histogram = setting("LATENCY_HISTOGRAM", 1, 0, 1);
    }
};
inline Limits limits;
inline bool verifyOnly = false;
struct Metrics {
    using Counter = atomic<unsigned long long>;
    Counter accepted{}, rejected{}, clients{}, timeouts{}, busy{}, queued{}, success{}, failed{},
        gets{}, sets{}, expired{}, walBytes{}, syncUs{}, syncCount{}, snapshotUs{}, snapshots{},
        recoveryUs{}, sumUs{}, syncErrors{}, snapshotErrors{};
    static constexpr array<int, 11> bounds = {1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000, 50000};
    array<Counter, bounds.size() + 1> buckets{};
    long long start = monotime();
    static unsigned long long elapsed(chrono::steady_clock::time_point t) {
        return static_cast<unsigned long long>(
            chrono::duration_cast<chrono::microseconds>(chrono::steady_clock::now() - t).count());
    }
    void observe(chrono::steady_clock::time_point t) {
        auto us = elapsed(t);
        sumUs.fetch_add(us, memory_order_relaxed);
        buckets[static_cast<size_t>(lower_bound(bounds.begin(), bounds.end(), us) - bounds.begin())]
            .fetch_add(1, memory_order_relaxed);
    }
    void append(ostream &out) {
        auto emit = [&](string_view key, auto const &v) { out << ",\"" << key << "\":" << v; };
        emit("clients", clients);
        emit("accepted_total", accepted);
        emit("rejected_total", rejected);
        emit("timeouts_total", timeouts);
        emit("workers_busy", busy);
        emit("pending_clients", queued);
        emit("success_total", success);
        emit("failed_total", failed);
        emit("get_total", gets);
        emit("set_total", sets);
        emit("expired_total", expired);
        emit("wal_written_bytes_total", walBytes);
        emit("sync_us_total", syncUs);
        emit("sync_total", syncCount);
        emit("sync_failures_total", syncErrors);
        emit("snapshot_us", snapshotUs);
        emit("snapshots_total", snapshots);
        emit("snapshot_failures_total", snapshotErrors);
        emit("recovery_us", recoveryUs);
        emit("uptime_seconds", (monotime() - start) / 1000);
        error_code ec;
        auto space = fs::space(".", ec);
        if (!ec) {
            emit("disk_available_bytes", space.available);
            emit("disk_capacity_bytes", space.capacity);
        }
        for (auto name : {"wal", "snap"}) {
            auto bytes = fs::file_size(string("flux.") + name, ec);
            if (!ec)
                emit(string(name) + "_bytes", bytes);
        }
        long pages = 0, rss = 0;
        if (ifstream("/proc/self/statm") >> pages >> rss)
            emit("rss_bytes", rss * sysconf(_SC_PAGESIZE));
        if (limits.histogram) {
            unsigned long long count = 0;
            for (size_t i = 0; i < buckets.size(); ++i) {
                count += buckets[i].load();
                emit("latency_" + (i == bounds.size() ? string("inf") : to_string(bounds[i])),
                     count);
            }
            emit("latency_sum_us", sumUs);
        }
        out << ",\"version\":\"0.8.0\"";
    }
};
inline Metrics metrics;
