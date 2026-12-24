// One outstanding batch per persistent connection. All latency timestamps use CLOCK_MONOTONIC.
#include <arpa/inet.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <iostream>
#include <fstream>
#include <random>
#include <string>
#include <vector>
#include <cmath>
#include <thread>
using namespace std;
using Tick=chrono::steady_clock;
using Time=Tick::time_point;
double sec(Time t){return chrono::duration<double>(Tick::now()-t).count();}
string field(const string& s){return "$"+to_string(s.size())+"\r\n"+s+"\r\n";}
string wire(initializer_list<string> args){
 string ret="*"+to_string(args.size())+"\r\n";
 for(auto& x:args)ret+=field(x);
 return ret;
}
struct Client{
 Time sent;
 string expected,input;
 long long issued=0,done=0;
 bool pending=false;
};
int main(int argc,char** argv){
 if(argc!=11)return 2;
 int port=stoi(argv[1]),clients=stoi(argv[2]),keys=stoi(argv[3]),bytes=stoi(argv[4]),depth=stoi(argv[5]);
 string mode=argv[6];double duration=stod(argv[7]);long long rate=stoll(argv[8]);
 mt19937 rng(stoul(argv[9]));string payload(bytes,'v'),value=field(payload);
 vector<pollfd> sockets;vector<Client> state(clients);
 long long errors=0,timeouts=0,done=0,issued=0,rx=0,tx=0,gets=0,hits=0;
 for(int i=0;i<clients;i++){
  int fd=socket(AF_INET,SOCK_STREAM,0);int one=1;
  sockaddr_in a{};a.sin_family=AF_INET;a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);a.sin_port=htons(port);
  timeval tv{3,0};setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&tv,sizeof(tv));
  setsockopt(fd,IPPROTO_TCP,TCP_NODELAY,&one,sizeof(one));
  if(connect(fd,(sockaddr*)&a,sizeof(a))!=0){perror("connect");return 3;}
  sockets.push_back({fd,POLLIN,0});
 }
 vector<uint64_t> hist(1000001);double sum=0,mx=0;
 auto start=Tick::now();
 int outstanding=0;
 while(true){
  double now=sec(start);bool finished=rate?issued>=llround(duration*rate):now>=duration;
  if(finished && outstanding==0)break;
  if(now>duration+8){timeouts+=outstanding*depth;break;}
  for(int i=0;i<clients;i++){
   Client& c=state[i];
   if(c.pending||sockets[i].fd<0||finished)continue;
   double due=rate?double(issued)/rate:0;
   if(rate && (due>=duration || sec(start)<due))break;
   string req;c.expected.clear();c.input.clear();
   for(int k=0;k<depth;k++){
    int choice=rng()%100;
    string key="k"+to_string(mode=="hot"?0:rng()%keys);
    bool write=mode=="set"||mode=="ttl"||(mode=="90r"&&choice>=90)||(mode=="80r"&&choice>=80)||(mode=="50r"&&choice>=50)||(mode=="churn"&&choice>=60&&choice<85);
    if(mode=="incr"){req+=wire({"INCR","counter"});}
    else if(mode=="churn"&&choice>=85){req+=wire({"DEL","aux"+to_string(i)});c.expected+=":*\r\n";}
    else if(write){
      if(mode=="churn")key="aux"+to_string(i);
      req+=mode=="ttl"?wire({"SET",key,payload,"EX","300"}):wire({"SET",key,payload});
      c.expected+="+OK\r\n";
    }else{
      bool missing=mode=="miss";req+=wire({"GET",missing?"absent"+key:key});
      c.expected+=missing?"$-1\r\n":value;gets++;hits+=!missing;
    }
   }
   c.sent=rate?start+chrono::nanoseconds(llround(due*1e9)):Tick::now();
   issued+=depth;c.issued+=depth;
   size_t pos=0;
   while(pos<req.size()){
    auto n=send(sockets[i].fd,req.data()+pos,req.size()-pos,MSG_NOSIGNAL);
    if(n<=0){errors+=depth;if(errno==EAGAIN)timeouts+=depth;close(sockets[i].fd);sockets[i].fd=-1;break;}
    pos+=n;tx+=n;
   }
   if(sockets[i].fd>=0){c.pending=true;outstanding++;}
  }
  if(!outstanding && rate){
   auto next=start+chrono::nanoseconds(llround(1e9*issued/rate));
   if(next>Tick::now())this_thread::sleep_until(next);
   continue;
  }
  if(!outstanding)break;
  int ready=poll(sockets.data(),sockets.size(),rate?0:50);
  if(ready<0 && errno!=EINTR)return 4;
  for(int i=0;i<clients;i++){
   Client& c=state[i];if(!c.pending)continue;
   bool timeout=sec(c.sent)>5;
   if(!sockets[i].revents&&!timeout)continue;
   char buf[65536];
   auto n=timeout?-1:recv(sockets[i].fd,buf,sizeof(buf),MSG_DONTWAIT);
   bool valid=false;
   if(n>0){
    rx+=n;c.input.append(buf,n);
    if(mode=="incr"){
     if(!c.input.ends_with("\r\n"))continue;
     valid=c.input.front()==':' && c.input.size()>3;
    }else{
     if(c.input.size()<c.expected.size() && c.input.front()!='-')continue;
     if(mode=="churn" && c.input.size()==c.expected.size())
      for(size_t j=0;j<c.expected.size();j++)if(c.expected[j]=='*' && (c.input[j]=='0'||c.input[j]=='1'))c.input[j]='*';
     valid=c.input==c.expected;
    }
   }
   if(valid){
    double us=sec(c.sent)*1e6;sum+=us;mx=max(mx,us);
    hist[min(1000000LL,llround(us))]++;done+=depth;c.done+=depth;
   }else{
    errors+=depth;if(timeout)timeouts+=depth;
    close(sockets[i].fd);sockets[i].fd=-1;
   }
   c.pending=false;outstanding--;
  }
 }
 double elapsed=sec(start);
 for(auto p:sockets)if(p.fd>=0)close(p.fd);
 auto quant=[&](double q){long long left=ceil(q*done/depth);for(int i=0;i<=1000000;i++){left-=hist[i];if(left<=0)return i;}return 1000000;};
 ofstream file(argv[10]);file<<"us,batches\n";
 for(int i=0;i<=1000000;i++)if(hist[i])file<<i<<","<<hist[i]<<"\n";
 long long least=state[0].done;for(auto& c:state)least=min(least,c.done);
 cout.precision(10);
 cout<<"{\"seconds\":"<<elapsed<<",\"attempts\":"<<issued<<",\"success\":"<<done<<",\"errors\":"<<issued-done
 <<",\"timeouts\":"<<timeouts<<",\"rx\":"<<rx<<",\"tx\":"<<tx<<",\"get_count\":"<<gets<<",\"hits\":"<<hits
 <<",\"min_client_ops\":"<<least<<",\"mean_us\":"<<sum*depth/max(1LL,done)<<",\"p50_us\":"<<quant(.5)<<",\"p90_us\":"<<quant(.9)
 <<",\"p95_us\":"<<quant(.95)<<",\"p99_us\":"<<quant(.99)<<",\"p999_us\":"<<quant(.999)<<",\"max_us\":"<<mx<<"}\n";
}
