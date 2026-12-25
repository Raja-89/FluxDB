// Test-only link wrappers. Sum elapsed time on the calling threads including scheduling delays.
#include <atomic>
#include <chrono>
#include <cstdio>
#include <pthread.h>
#include <unistd.h>
using namespace std;
struct Meter {
    atomic<long long> calls{0}, elapsed{0}, over10{0}, over1000{0};
    void account(chrono::steady_clock::time_point start) {
        auto ns=chrono::duration_cast<chrono::nanoseconds>(chrono::steady_clock::now()-start).count();
        ++calls;elapsed+=ns;
        if(ns>10000)++over10;
        if(ns>1000000)++over1000;
    }
    void print(const char *op) {
        fprintf(stderr,"%s calls=%lld total_ns=%lld gt10us=%lld gt1ms=%lld\n",op,calls.load(),elapsed.load(),over10.load(),over1000.load());
    }
};
static Meter locks,writes,flushes;
extern "C" {
int __real_pthread_mutex_lock(pthread_mutex_t*);
int __wrap_pthread_mutex_lock(pthread_mutex_t* m) {
 auto t=chrono::steady_clock::now();int v=__real_pthread_mutex_lock(m);locks.account(t);return v;
}
ssize_t __real_write(int, const void*, size_t);
ssize_t __wrap_write(int fd,const void* b,size_t n){
 auto t=chrono::steady_clock::now();auto v=__real_write(fd,b,n);writes.account(t);return v;
}
int __real_fdatasync(int);
int __wrap_fdatasync(int fd){
 auto t=chrono::steady_clock::now();int v=__real_fdatasync(fd);flushes.account(t);return v;
}
}
__attribute__((destructor)) static void report(){
 locks.print("mutex");writes.print("write");flushes.print("fdatasync");
}
