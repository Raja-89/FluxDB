#pragma once
#include "metrics.hpp"

// Length-prefixed fields allow arbitrary byte strings, including newlines.
inline void field(string &out, string_view value) {
    out += to_string(value.size()) + ":";
    out += value;
}
inline string_view take(string_view &in) {
    auto pos = in.find(':');
    if (pos == in.npos)
        throw runtime_error("missing field");
    size_t len = lengthNumber(in.substr(0, pos));
    in.remove_prefix(pos + 1);
    if (len > in.size())
        throw runtime_error("short field");
    auto result = in.substr(0, len);
    in.remove_prefix(len);
    return result;
}
inline uint32_t checksum(string_view s) {
    uint32_t h = 2166136261u;
    for (char c : s)
        h = (h ^ static_cast<unsigned char>(c)) * 16777619u;
    return h;
}
// V2 protects the framing independently of the payload. Sequence zero is a
// snapshot.
inline string frame(string_view payload, const string &identity, uint64_t generation,
                    uint64_t sequence) {
    string header = to_string(payload.size()) + " " + to_string(checksum(payload)) + " V2 " +
                    identity + " " + to_string(generation) + " " + to_string(sequence);
    header += " " + to_string(checksum(header)) + "\n";
    header.append(payload);
    return header;
}
inline string newIdentity() {
    string id;
    if (!(ifstream("/proc/sys/kernel/random/uuid") >> id) || id.size() != 36)
        throw runtime_error("cannot generate database identity");
    return id;
}
struct Descriptor {
    int fd;
    explicit Descriptor(int value = -1) : fd(value) {}
    Descriptor(const Descriptor &) = delete;
    Descriptor &operator=(const Descriptor &) = delete;
    ~Descriptor() {
        if (fd >= 0)
            close(fd);
    }
};
inline thread_local bool checkpointing = false;
inline void requireIO(bool success) {
    if (!success) {
        int saved = errno;
        if (checkpointing)
            ++metrics.snapshotErrors;
        cerr << "Fatal storage error: sync_failures=" << metrics.syncErrors
             << " snapshot_failures=" << metrics.snapshotErrors
             << "; inspect disk and permissions before restart\n";
        errno = saved;
        perror("FluxDB storage failure");
        _exit(2); // never acknowledge a write after a failed append or sync
    }
}
inline void appendAll(int fd, string_view data) {
    while (!data.empty()) {
        auto n = write(fd, data.data(), data.size());
        if (n < 0 && errno == EINTR)
            continue;
        requireIO(n > 0);
        data.remove_prefix(static_cast<size_t>(n));
    }
}
struct Journal {
    Descriptor directory{open(".", O_RDONLY | O_DIRECTORY)}, file;
    int dir = directory.fd;
    string identity;
    uint64_t generation = 0, sequence = 0;
    bool initialized = false;
    bool hadWal = false, hadSnapshot = false;
    string policy = env("SYNC", "everysec");
    mutex guard;
    long long revision = 0;
    deque<string> recent;
    size_t retained = 0;

    static string manifest(const string &id, uint64_t gen) {
        string text = "FluxDB2 " + id + " " + to_string(gen);
        return text + " " + to_string(checksum(text)) + "\n";
    }
    Journal() {
        if (policy != "always" && policy != "everysec" && policy != "os")
            throw runtime_error("invalid SYNC");
        if (dir < 0 || flock(dir, LOCK_EX | LOCK_NB))
            throw runtime_error("data directory unavailable or locked");
        hadWal = fs::exists("flux.wal");
        hadSnapshot = fs::exists("flux.snap");
        initialized = fs::exists("flux.meta");
        string expected = env("EXPECTED_DB_ID");
        if (verifyOnly && !initialized)
            throw runtime_error("verification requires FluxDB2 metadata");
        if (initialized) {
            ifstream in("flux.meta");
            string tag;
            if (fs::file_size("flux.meta") > 128 || !(in >> tag >> identity >> generation) ||
                identity.size() != 36 || !generation || generation >= INT64_MAX ||
                (!expected.empty() && identity != expected))
                throw runtime_error("invalid or unexpected database identity");
            in.seekg(0);
            string text((istreambuf_iterator<char>(in)), {});
            if (tag != "FluxDB2")
                throw runtime_error("unsupported storage version, expected FluxDB2");
            for (size_t i = 0; i < identity.size(); ++i) {
                bool dash = i == 8 || i == 13 || i == 18 || i == 23;
                if (dash ? identity[i] != '-' : !isxdigit(static_cast<unsigned char>(identity[i])))
                    throw runtime_error("invalid storage UUID");
            }
            if (text != manifest(identity, generation))
                throw runtime_error("corrupt database manifest");
            if (!hadWal || !hadSnapshot)
                throw runtime_error("initialized database missing WAL or snapshot");
        } else {
            if (!expected.empty())
                throw runtime_error("expected an initialized database");
            identity = newIdentity();
        }
        if (hadWal)
            openWal(false);
    }
    void openWal(bool create) {
        file.fd = open("flux.wal",
                       (verifyOnly ? O_RDONLY : O_WRONLY | O_APPEND) | O_NOFOLLOW |
                           (create ? O_CREAT | O_EXCL : 0),
                       0600);
        if (file.fd < 0 || flock(file.fd, LOCK_EX | LOCK_NB))
            throw runtime_error("WAL unavailable or locked");
        if (!verifyOnly)
            requireIO(fsync(dir) == 0);
    }
    void sync() {
        if (file.fd >= 0 && !verifyOnly) {
            auto start = chrono::steady_clock::now();
            if (fdatasync(file.fd) != 0) {
                ++metrics.syncErrors;
                requireIO(false);
            }
            metrics.syncUs += Metrics::elapsed(start);
            ++metrics.syncCount;
        }
    }
    void publish(const char *temp, const char *name, const string &bytes) {
        int fd = open(temp, O_CREAT | O_TRUNC | O_WRONLY | O_NOFOLLOW, 0600);
        requireIO(fd >= 0);
        appendAll(fd, bytes);
        requireIO(fsync(fd) == 0 && close(fd) == 0 && rename(temp, name) == 0 && fsync(dir) == 0);
    }
    void finishCheckpoint(uint64_t next) {
        requireIO(ftruncate(file.fd, 0) == 0);
        sync();
        publish("flux.meta.tmp", "flux.meta", manifest(identity, next));
        generation = next;
        initialized = true;
        sequence = 0;
    }
    void checkpoint(const string &state) {
        auto start = chrono::steady_clock::now();
        checkpointing = true;
        auto next = generation + 1;
        publish("flux.tmp", "flux.snap", frame(state, identity, next, 0));
        finishCheckpoint(next);
        metrics.snapshotUs = Metrics::elapsed(start);
        ++metrics.snapshots;
        checkpointing = false;
    }
    void commit(const string &change) {
        lock_guard lock(guard);
        auto bytes = frame(change, identity, generation, ++sequence);
        appendAll(file.fd, bytes);
        metrics.walBytes += bytes.size();
        if (policy == "always")
            sync();
        ++revision;
        recent.push_back(change);
        retained += change.size();
        while (retained > 8388608 || recent.size() > 16384) {
            retained -= recent.front().size();
            recent.pop_front();
        }
    }

    struct Header {
        uint64_t length, hash, gen = 0, seq = 0;
        string id;
    };
    static Header decode(const string &text) {
        auto first = text.find(' '), second = text.find(' ', first + 1);
        if (first == string::npos)
            throw runtime_error("bad record header");
        Header h{};
        if (second != string::npos) {
            auto last = text.rfind(' ');
            if (last <= second)
                throw runtime_error("incomplete record header");
            auto prefix = string_view(text).substr(0, last);
            if (number(string_view(text).substr(last + 1), 0, UINT32_MAX) != checksum(prefix))
                throw runtime_error("corrupt record header");
            string_view rest = prefix.substr(second + 1);
            if (!rest.starts_with("V2 ") || rest.size() < 43 || rest[39] != ' ')
                throw runtime_error("unknown record format");
            h.id = rest.substr(3, 36);
            rest.remove_prefix(40);
            auto space = rest.find(' ');
            if (space == rest.npos)
                throw runtime_error("bad record generation");
            h.gen = lengthNumber(rest.substr(0, space), 1, INT64_MAX - 1);
            h.seq = lengthNumber(rest.substr(space + 1));
        }
        h.length = lengthNumber(string_view(text).substr(0, first));
        h.hash =
            lengthNumber(string_view(text).substr(first + 1, second - first - 1), 0, UINT32_MAX);
        return h;
    }
    // Only a prefix that this writer could have emitted is a torn V2 header.
    bool headerPrefix(string_view fragment) const {
        for (int i = 0; i < 2; ++i) {
            auto end = fragment.find(' ');
            auto digits = fragment.substr(0, end);
            if (digits.empty() || digits.find_first_not_of("0123456789") != digits.npos)
                return false;
            number(digits, i == 0 ? 1 : 0, i == 0 ? INT64_MAX : UINT32_MAX);
            if (end == fragment.npos)
                return true;
            fragment.remove_prefix(end + 1);
            if (fragment.empty())
                return true;
        }
        string suffix =
            "V2 " + identity + " " + to_string(generation) + " " + to_string(sequence + 1) + " ";
        if (fragment.size() <= suffix.size())
            return suffix.starts_with(fragment);
        if (!fragment.starts_with(suffix))
            return false;
        fragment.remove_prefix(suffix.size());
        return fragment.size() <= 10 && fragment.find_first_not_of("0123456789") == fragment.npos;
    }
    // Complete validation precedes repair. The caller runs before starting any
    // worker.
    void recover(auto apply, auto image, auto checkCapacity) {
        uint64_t snapshotGeneration = generation;
        size_t tail = 0;
        bool torn = false;
        auto replay = [&](const string &path, bool log) {
            ifstream in(path, ios::binary);
            if (!in)
                throw runtime_error("cannot open " + path);
            size_t valid = 0, total = fs::file_size(path);
            while (valid < total) {
                char buf[161]{};
                in.getline(buf, sizeof(buf));
                if (in.bad() || in.fail())
                    throw runtime_error("invalid or oversized header in " + path);
                if (in.eof()) {
                    string_view partial(buf, static_cast<size_t>(in.gcount()));
                    if (!log || !initialized || !headerPrefix(partial))
                        throw runtime_error("invalid partial header in " + path);
                    break;
                }
                size_t headerBytes = static_cast<size_t>(in.gcount());
                auto h = decode(string(buf, headerBytes - 1));
                size_t remaining = total - valid - headerBytes;
                if (h.id.empty()) {
                    // Old two-field frames cannot prove their declared size. Never
                    // discard an intact record after a damaged legacy length. A fragment
                    // without even one field separator cannot contain a complete change.
                    if (initialized && log && h.length > remaining && remaining <= 64) {
                        string fragment(remaining, 0);
                        if (in.read(fragment.data(), static_cast<streamsize>(remaining)) &&
                            fragment.find_first_of(":\n") == fragment.npos)
                            break;
                    }
                    if (initialized || h.length > remaining)
                        throw runtime_error("ambiguous legacy record in " + path);
                } else if (!initialized) {
                    if (log || hadWal || h.seq)
                        throw runtime_error("missing database manifest");
                    // A standalone snapshot is the supported backup import path.
                } else {
                    if (h.id != identity)
                        throw runtime_error("storage identity mismatch");
                    if (log) {
                        if (h.gen != generation || h.seq != sequence + 1 || h.length == 0)
                            throw runtime_error("WAL sequence or generation mismatch");
                    } else {
                        if (h.seq != 0 || (h.gen != generation && h.gen != generation + 1))
                            throw runtime_error("snapshot generation mismatch");
                        snapshotGeneration = h.gen;
                    }
                }
                if (h.length > remaining) {
                    if (!log || h.id.empty())
                        throw runtime_error("incomplete snapshot");
                    break;
                }
                if (!log && h.length != remaining)
                    throw runtime_error("extra snapshot records");
                string payload(h.length, 0);
                if (!in.read(payload.data(), static_cast<streamsize>(h.length)) ||
                    checksum(payload) != h.hash)
                    throw runtime_error("corrupt " + path);
                // A published newer image already contains every pre-rotation write.
                if (!log || snapshotGeneration == generation)
                    apply(payload);
                valid += headerBytes + h.length;
                if (log)
                    ++sequence;
            }
            if (!log && (!valid || valid != total))
                throw runtime_error("incomplete snapshot");
            if (log && valid != total) {
                tail = valid;
                torn = true;
            }
        };
        if (hadSnapshot)
            replay("flux.snap", false);
        if (hadWal)
            replay("flux.wal", true);
        checkCapacity();
        if (verifyOnly) {
            if (torn || snapshotGeneration != generation)
                throw runtime_error("offline verification requires complete, "
                                    "checkpoint-consistent files");
            return;
        }
        if (!initialized) {
            if (!hadWal)
                openWal(true);
            checkpoint(image());
        } else if (snapshotGeneration != generation) {
            finishCheckpoint(snapshotGeneration);
        } else if (torn) {
            cerr << "Discarding incomplete WAL tail at " << tail << '\n';
            requireIO(ftruncate(file.fd, static_cast<off_t>(tail)) == 0);
            sync();
        }
    }
};
