FROM gcc:14 AS build
WORKDIR /build
COPY src/ src/
RUN g++ -std=c++20 -O3 -pthread -static-libstdc++ -static-libgcc src/main.cpp -o fluxdb

FROM python:3.12-slim
WORKDIR /app
COPY --from=build /build/fluxdb /usr/local/bin/fluxdb
COPY api.py flux.py ./
COPY web/ web/
RUN mkdir /data && chown 10001:10001 /data
ENV DATA_DIR=/data BIND=0.0.0.0 HTTP_BIND=0.0.0.0 PYTHONDONTWRITEBYTECODE=1
USER 10001:10001
CMD ["fluxdb"]
