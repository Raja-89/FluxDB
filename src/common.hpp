#pragma once
#include <algorithm>
#include <atomic>
#include <cctype>
#include <charconv>
#include <chrono>
#include <deque>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <list>
#include <map>
#include <mutex>
#include <sstream>
#include <sys/file.h>
#include <thread>
#include <unistd.h>
#include <unordered_map>
#include <vector>
using namespace std;
namespace fs = std::filesystem;
using Args = vector<string>;
inline long long millis() {
    return chrono::duration_cast<chrono::milliseconds>(
               chrono::system_clock::now().time_since_epoch())
        .count();
}
inline string env(const char *name, const string &fallback = "") {
    auto p = getenv(name);
    return p ? p : fallback;
}
inline long long number(string_view s, long long low = 0, long long high = INT64_MAX) {
    long long n;
    auto [end, err] = from_chars(s.data(), s.data() + s.size(), n);
    if (err != errc{} || end != s.data() + s.size() || n < low || n > high)
        throw invalid_argument("invalid integer or out of range");
    return n;
}
// FluxDB targets 64-bit Linux. All decoded lengths pass through the signed
// wire-format range check before conversion to native container sizes.
static_assert(sizeof(size_t) >= sizeof(long long) && sizeof(off_t) >= sizeof(long long));
inline size_t lengthNumber(string_view s, long long low = 0, long long high = INT64_MAX) {
    return static_cast<size_t>(number(s, low, high));
}
inline string upper(string s) {
    for (auto &c : s)
        c = static_cast<char>(toupper(static_cast<unsigned char>(c)));
    return s;
}
inline string bulk(const string &s) { return "$" + to_string(s.size()) + "\r\n" + s + "\r\n"; }
inline string integer(long long n) { return ":" + to_string(n) + "\r\n"; }
inline const string ok = "+OK\r\n", nil = "$-1\r\n";
inline constexpr size_t maxFrame = 1024u * 1024u;

// Incomplete frames leave the input untouched. Inline mode is for terminals.
inline bool parse(string_view data, Args &args, size_t &used) {
    if (data.empty())
        return false;
    auto end = data.find('\n');
    if (end == data.npos)
        return false;
    used = end + 1;
    if (data.front() != '*') {
        istringstream in(string(data.substr(0, end)));
        string arg;
        while (in >> ws && !in.eof()) {
            if (!(in >> quoted(arg)))
                throw invalid_argument("bad quotes");
            args.push_back(arg);
            if (args.size() > 8)
                throw invalid_argument("too many arguments");
        }
        return true;
    }
    if (end < 2 || data[end - 1] != '\r')
        throw invalid_argument("bad array");
    auto count = number(data.substr(1, end - 2), 1, 8);
    for (int i = 0; i < count; i++) {
        end = data.find("\r\n", used);
        if (end == data.npos)
            return false;
        if (data[used] != '$' || end <= used + 1)
            throw invalid_argument("expected bulk string");
        size_t len = lengthNumber(data.substr(used + 1, end - used - 1), 0, maxFrame);
        used = end + 2;
        if (data.size() < used + len + 2)
            return false;
        if (data.substr(used + len, 2) != "\r\n")
            throw invalid_argument("bad terminator");
        args.emplace_back(data.substr(used, len));
        used += len + 2;
    }
    return true;
}
