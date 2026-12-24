#include "store.hpp"
#include <arpa/inet.h>
#include <csignal>
#include <netdb.h>
#include <netinet/tcp.h>
#include <sys/epoll.h>

static atomic<bool> stopping{false};
static_assert(atomic<bool>::is_always_lock_free);

using Socket = Descriptor;
struct Client {
    string input, output;
    size_t sent = 0;
    bool done = false;
    long long last = monotime(), reading = 0, writing = 0;
    bool queued = false;
    void pending(bool state) {
        if (state != queued) {
            if (state)
                ++metrics.queued;
            else
                --metrics.queued;
            queued = state;
        }
    }
    ~Client() { pending(false); }
    bool expired(long long now) const {
        return now - last > limits.idle * 1000LL ||
               (reading && now - reading > limits.read * 1000LL) ||
               (writing && now - writing > limits.write * 1000LL);
    }
    void process(Store &store) {
        size_t cursor = 0;
        size_t remaining = limits.pipeline;
        while (cursor < input.size() && output.size() + 64 <= limits.output && remaining--) {
            Args args;
            size_t used = 0;
            try {
                if (!parse(string_view(input).substr(cursor), args, used))
                    break;
                if (used > limits.request)
                    throw invalid_argument("oversize");
            } catch (const invalid_argument &) {
                ++metrics.failed;
                output += "-ERR protocol error\r\n";
                done = true;
                break;
            }
            // Defer before dispatch so a large response never repeats an operation.
            if (!output.empty() && !args.empty() &&
                (args[0].size() == 4 || limits.output - output.size() < maxFrame + 32)) {
                auto name = upper(args[0]);
                if (name == "SYNC" || ((name == "GET" || name == "INFO") &&
                                       limits.output - output.size() < maxFrame + 32))
                    break;
            }
            cursor += used;
            auto start =
                limits.histogram ? chrono::steady_clock::now() : chrono::steady_clock::time_point{};
            string reply;
            try {
                reply = store.execute(args);
            } catch (const invalid_argument &) {
                reply = "-ERR invalid integer or overflow\r\n";
            }
            if (limits.histogram)
                metrics.observe(start);
            // SYNC uses the separate replication budget. Writes always fit the
            // 64-byte reserve.
            if (reply.size() > limits.output - output.size()) {
                if (args.empty() || upper(args[0]) != "SYNC")
                    reply = "-ERR output limit\r\n";
            }
            if (reply.starts_with("-"))
                ++metrics.failed;
            else
                ++metrics.success;
            if (output.empty())
                output = std::move(reply);
            else
                output += reply;
        }
        input.erase(0, cursor);
        pending(!input.empty() && !output.empty());
        if (input.empty() || !output.empty())
            reading = 0;
        else if (!reading)
            reading = monotime();
        if (!output.empty() && !writing)
            writing = monotime();
        if (output.empty() && input.size() >= limits.request) {
            ++metrics.failed;
            output += "-ERR frame too large\r\n";
            done = true;
        }
    }
    bool handle(int fd, Store &store) {
        last = monotime();
        if (output.empty() && !done) {
            char buf[16384];
            auto n = recv(fd, buf, min(sizeof(buf), limits.input - input.size()), 0);
            if (n <= 0)
                return n < 0 && (errno == EAGAIN || errno == EINTR);
            input.append(buf, static_cast<size_t>(n));
            process(store);
        }
        if (!output.empty()) {
            auto n = send(fd, output.data() + sent, output.size() - sent, MSG_NOSIGNAL);
            if (n <= 0)
                return n < 0 && (errno == EAGAIN || errno == EINTR);
            sent += static_cast<size_t>(n);
            if (sent == output.size()) {
                string().swap(output);
                sent = 0;
                writing = 0;
                if (done)
                    return false;
                if (!input.empty())
                    process(store);
            }
        }
        return true;
    }
};
// Each pool worker owns its sockets for their whole lifetime, preserving
// pipeline order.
void bindListener(const Socket &listener, int port) {
    int one = 1;
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(static_cast<uint16_t>(port));
    if (inet_pton(AF_INET, env("BIND", "127.0.0.1").c_str(), &address.sin_addr) != 1)
        throw invalid_argument("invalid IPv4 BIND");
    if ((ntohl(address.sin_addr.s_addr) >> 24) != 127 && env("ALLOW_PRIVATE_BIND") != "1")
        throw invalid_argument("non-loopback bind requires ALLOW_PRIVATE_BIND=1 on "
                               "an isolated network");
    if (setsockopt(listener.fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one)) ||
        bind(listener.fd, (sockaddr *)&address, sizeof(address)) || listen(listener.fd, 1024)) {
        perror("listener");
        exit(1);
    }
}
// One shared listener prevents unrelated processes from joining our accept
// pool.
void worker(Store &store, const Socket &listener, int limit) {
    Socket poll{epoll_create1(0)};
    int one = 1;
    auto watch = [&](int fd, int action, uint32_t flags) {
        epoll_event ev{};
        ev.events = flags;
        ev.data.fd = fd;
        return epoll_ctl(poll.fd, action, fd, &ev) == 0;
    };
    if (!watch(listener.fd, EPOLL_CTL_ADD, EPOLLIN))
        exit(1);
    unordered_map<int, Client> sessions;
    epoll_event events[128];
    auto sweep = monotime();
    while (!stopping) {
        int count = epoll_wait(poll.fd, events, 128, 200);
        if (count < 0 && errno != EINTR) {
            perror("epoll");
            exit(1);
        }
        for (int i = 0; i < count; i++) {
            int fd = events[i].data.fd;
            if (fd == listener.fd) {
                for (int j = 0; j < 64; j++) {
                    int c = accept4(fd, nullptr, nullptr, SOCK_NONBLOCK);
                    if (c < 0) {
                        if (errno == EMFILE || errno == ENFILE) {
                            ++metrics.rejected;
                            this_thread::sleep_for(10ms);
                        }
                        break;
                    }
                    ++metrics.accepted;
                    if (++metrics.clients > static_cast<unsigned>(limit) ||
                        !watch(c, EPOLL_CTL_ADD, EPOLLIN)) {
                        --metrics.clients;
                        ++metrics.rejected;
                        close(c);
                        continue;
                    }
                    setsockopt(c, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
                    sessions.try_emplace(c);
                }
            } else {
                auto &client = sessions.at(fd);
                ++metrics.busy;
                bool live = client.handle(fd, store);
                --metrics.busy;
                if (!live ||
                    !watch(fd, EPOLL_CTL_MOD, client.output.empty() ? EPOLLIN : EPOLLOUT)) {
                    sessions.erase(fd);
                    close(fd);
                    --metrics.clients;
                }
            }
        }
        if (monotime() - sweep >= 500) {
            sweep = monotime();
            for (auto it = sessions.begin(); it != sessions.end();) {
                if (it->second.expired(sweep)) {
                    ++metrics.timeouts;
                    close(it->first);
                    it = sessions.erase(it);
                    --metrics.clients;
                } else
                    ++it;
            }
        }
    }
    for (auto &[fd, c] : sessions)
        close(fd);
}
string fetch(const string &host, int port, const string &request, size_t limit) {
    addrinfo hints{}, *result = nullptr;
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(host.c_str(), to_string(port).c_str(), &hints, &result))
        throw runtime_error("DNS");
    Socket sock{socket(AF_INET, SOCK_STREAM, 0)};
    timeval timeout{2, 0};
    for (int option : {SO_RCVTIMEO, SO_SNDTIMEO})
        setsockopt(sock.fd, SOL_SOCKET, option, &timeout, sizeof(timeout));
    int status = connect(sock.fd, result->ai_addr, result->ai_addrlen);
    freeaddrinfo(result);
    if (status ||
        send(sock.fd, request.data(), request.size(), MSG_NOSIGNAL) != (ssize_t)request.size())
        throw runtime_error("connection");
    string data;
    size_t target = 0, start = 0;
    while (!target || data.size() < target) {
        char buf[65536];
        auto n = recv(sock.fd, buf, sizeof(buf), 0);
        if (n <= 0 || stopping)
            throw runtime_error("incomplete sync");
        data.append(buf, static_cast<size_t>(n));
        if (!target) {
            auto end = data.find("\r\n");
            if (data.front() != '$' || (end == string::npos && data.size() > 32))
                throw runtime_error("sync rejected");
            if (end != string::npos) {
                start = end + 2;
                target = start +
                         lengthNumber(data.substr(1, end - 1), 0, static_cast<long long>(limit)) +
                         2;
            }
        }
    }
    if (data.size() != target || !data.ends_with("\r\n"))
        throw runtime_error("invalid sync trailer");
    return data.substr(start, target - start - 2);
}
void replicate(Store &db, int port) {
    string token = "-";
    while (!stopping) {
        try {
            auto req = "SYNC " + token + " " + to_string(db.offset.load()) + " V2\r\n";
            token = db.receive(fetch(db.upstream, port, req, limits.replica), true);
        } catch (const exception &e) {
            token = "-"; // The next successful pull must be a full, verified image.
            if (stopping)
                break;
            cerr << "Sync retry: " << e.what() << '\n';
            this_thread::sleep_for(500ms);
        }
        this_thread::sleep_for(200ms);
    }
}
int main(int argc, char **argv) try {
    if (argc == 2 && string_view(argv[1]) == "--version") {
        cout << "FluxDB 0.8.0 storage FluxDB2 replication V2\n";
        return 0;
    }
    verifyOnly = argc == 2 && string_view(argv[1]) == "--verify";
    if (argc != 1 && !verifyOnly)
        throw invalid_argument("usage: fluxdb [--version|--verify]");
    limits.load();
    signal(SIGINT, [](int) { stopping = 1; });
    signal(SIGTERM, [](int) { stopping = 1; });
    auto path = env("DATA_DIR", "data");
    if (!verifyOnly)
        fs::create_directories(path);
    fs::current_path(path);
    int port = setting("PORT", 6380, 1, 65535);
    int count = setting("WORKERS", 4, 1, 128);
    int limit = setting("MAX_CLIENTS", 12000, 1, 1000000);
    int interval = setting("SNAPSHOT_SEC", 300, 0, 86400);
    int remote = setting("PRIMARY_PORT", 6380, 1, 65535);
    if (verifyOnly) {
        if (!env("PRIMARY").empty())
            throw runtime_error("verify primary storage offline");
        Store db;
        cout << "FluxDB2 " << db.journal.identity << " generation " << db.journal.generation
             << " records " << db.journal.sequence << endl;
        return 0;
    }
    Socket listener{socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0)};
    bindListener(listener, port);
    auto recoveryStart = chrono::steady_clock::now();
    Store db;
    metrics.recoveryUs = Metrics::elapsed(recoveryStart);
    if (!limits.replica)
        limits.replica = min<size_t>(INT32_MAX, db.budget * db.shards.size() + 9000000);
    cerr << "FluxDB 0.8.0 ready, recovery_us=" << metrics.recoveryUs << " storage=FluxDB2" << endl;
    vector<thread> workers;
    if (!db.upstream.empty())
        workers.emplace_back(replicate, ref(db), remote);
    for (int i = 0; i < count; i++)
        workers.emplace_back(worker, ref(db), cref(listener), limit);
    cout << "FluxDB " << (db.upstream.empty() ? "primary" : "replica") << " on port " << port
         << endl;
    auto last = chrono::steady_clock::now();
    unsigned tick = 0;
    while (!stopping) {
        this_thread::sleep_for(100ms);
        for (auto &s : db.shards) {
            lock_guard lock(s.guard);
            s.expire(millis());
        }
        if (!db.upstream.empty())
            continue;
        if (++tick % 10 == 0 && db.journal.policy == "everysec")
            db.journal.sync();
        if (interval && chrono::steady_clock::now() - last >= chrono::seconds(interval)) {
            db.save();
            last = chrono::steady_clock::now();
        }
    }
    for (auto &t : workers)
        t.join();
    db.journal.sync();
} catch (const exception &e) {
    cerr << e.what() << endl;
    return 1;
}
