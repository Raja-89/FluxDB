#include "store.hpp"
#include <arpa/inet.h>
#include <csignal>
#include <netdb.h>
#include <netinet/tcp.h>
#include <sys/epoll.h>

static atomic<bool> stopping{false};
static_assert(atomic<bool>::is_always_lock_free);
static atomic<int> clients = 0;
using Socket = Descriptor;
struct Client {
    string input, output;
    size_t sent = 0;
    bool done = false;
    long long last = millis();
    void process(Store &store) {
        size_t cursor = 0;
        while (cursor < input.size() && output.size() < maxFrame) {
            Args args;
            size_t used = 0;
            try {
                if (!parse(string_view(input).substr(cursor), args, used))
                    break;
                if (used > maxFrame)
                    throw invalid_argument("oversize");
            } catch (const invalid_argument &) {
                output += "-ERR protocol error\r\n";
                done = true;
                break;
            }
            cursor += used;
            try {
                output += store.execute(args);
            } catch (const invalid_argument &) {
                output += "-ERR invalid integer or overflow\r\n";
            }
        }
        input.erase(0, cursor);
        if (input.size() > maxFrame) {
            output += "-ERR frame too large\r\n";
            done = true;
        }
    }
    bool handle(int fd, Store &store) {
        last = millis();
        if (output.empty() && !done) {
            char buf[16384];
            auto n = recv(fd, buf, sizeof(buf), 0);
            if (n <= 0)
                return n < 0 && (errno == EAGAIN || errno == EINTR);
            input.append(buf, n);
            process(store);
        }
        if (!output.empty()) {
            auto n = send(fd, output.data() + sent, output.size() - sent, MSG_NOSIGNAL);
            if (n <= 0)
                return n < 0 && (errno == EAGAIN || errno == EINTR);
            sent += n;
            if (sent == output.size()) {
                string().swap(output);
                sent = 0;
                if (done)
                    return false;
                if (!input.empty())
                    process(store);
            }
        }
        return true;
    }
};
// Each pool worker owns its sockets for their whole lifetime, preserving pipeline order.
void bindListener(const Socket &listener, int port) {
    int one = 1;
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(port);
    if (inet_pton(AF_INET, env("BIND", "127.0.0.1").c_str(), &address.sin_addr) != 1 ||
        setsockopt(listener.fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one)) ||
        bind(listener.fd, (sockaddr *)&address, sizeof(address)) || listen(listener.fd, 1024)) {
        perror("listener");
        exit(1);
    }
}
// One shared listener prevents unrelated processes from joining our accept pool.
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
    auto sweep = millis();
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
                    if (c < 0)
                        break;
                    if (++clients > limit || !watch(c, EPOLL_CTL_ADD, EPOLLIN)) {
                        --clients;
                        close(c);
                        continue;
                    }
                    setsockopt(c, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
                    sessions.try_emplace(c);
                }
            } else {
                auto &client = sessions.at(fd);
                if (!client.handle(fd, store) ||
                    !watch(fd, EPOLL_CTL_MOD, client.output.empty() ? EPOLLIN : EPOLLOUT)) {
                    sessions.erase(fd);
                    close(fd);
                    --clients;
                }
            }
        }
        if (millis() - sweep >= 10000) {
            sweep = millis();
            for (auto it = sessions.begin(); it != sessions.end();) {
                if (sweep - it->second.last > 300000) {
                    close(it->first);
                    it = sessions.erase(it);
                    --clients;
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
        if (n <= 0)
            throw runtime_error("incomplete sync");
        data.append(buf, n);
        if (!target) {
            auto end = data.find("\r\n");
            if (data.front() != '$' || (end == string::npos && data.size() > 32))
                throw runtime_error("sync rejected");
            if (end != string::npos) {
                start = end + 2;
                target = start + number(data.substr(1, end - 1), 0, limit) + 2;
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
            token = db.receive(
                fetch(db.upstream, port, req, db.budget * db.shards.size() + 9000000), true);
        } catch (const exception &e) {
            token = "-"; // The next successful pull must be a full, verified image.
            cerr << "Sync retry: " << e.what() << '\n';
            this_thread::sleep_for(500ms);
        }
        this_thread::sleep_for(200ms);
    }
}
int main() try {
    signal(SIGINT, [](int) { stopping = 1; });
    signal(SIGTERM, [](int) { stopping = 1; });
    auto path = env("DATA_DIR", "data");
    fs::create_directories(path);
    fs::current_path(path);
    int port = number(env("PORT", "6380"), 1, 65535);
    int count = number(env("WORKERS", "4"), 1, 128);
    int limit = number(env("MAX_CLIENTS", "12000"), 1, 1000000);
    int interval = number(env("SNAPSHOT_SEC", "300"), 0, 86400);
    int remote = number(env("PRIMARY_PORT", "6380"), 1, 65535);
    Socket listener{socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0)};
    bindListener(listener, port);
    Store db;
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
