// Benchmark-only blocking transports. Use with tools/bench.py in ephemeral directories.
#include "../src/store.hpp"
#include <arpa/inet.h>
#include <sys/socket.h>

void serve(int fd, Store &db) {
    string input;
    char buffer[8192];
    while (true) {
        auto n = recv(fd, buffer, sizeof(buffer), 0);
        if (n <= 0)
            break;
        input.append(buffer, n);
        string out;
        size_t cursor = 0;
        while (cursor < input.size()) {
            Args args;
            size_t used;
            if (!parse(string_view(input).substr(cursor), args, used))
                break;
            cursor += used;
            out += db.execute(args);
        }
        input.erase(0, cursor);
        size_t pos = 0;
        while (pos < out.size()) {
            auto written = send(fd, out.data() + pos, out.size() - pos, MSG_NOSIGNAL);
            if (written <= 0) {
                close(fd);
                return;
            }
            pos += written;
        }
    }
    close(fd);
}
int main() {
    fs::current_path(env("DATA_DIR"));
    Store store;
    int server = socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(number(env("PORT")));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(server, (sockaddr *)&addr, sizeof(addr)) || listen(server, 512))
        return 1;
    while (true) {
        int fd = accept(server, nullptr, nullptr);
        if (fd < 0)
            return 2;
        if (env("TRANSPORT") == "blocking")
            serve(fd, store);
        else
            thread(serve, fd, ref(store)).detach();
    }
}
