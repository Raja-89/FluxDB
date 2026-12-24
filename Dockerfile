FROM gcc:14@sha256:5a07fd96b737548c7e4a006560bbec0b7b9ee49903d23b25d0241def7d372567 AS build
WORKDIR /build
COPY src/ src/
RUN g++ -std=c++20 -O3 -pthread -static-libstdc++ -static-libgcc src/main.cpp -o fluxdb

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
WORKDIR /app
COPY --from=build /build/fluxdb /usr/local/bin/fluxdb
COPY api.py gateway_config.py flux.py ./
COPY web/ web/
COPY demo/ demo/
RUN mkdir /data && chown 10001:10001 /data
ENV DATA_DIR=/data PYTHONDONTWRITEBYTECODE=1
COPY scripts/storage.py /app/storage.py
ENV FLUXDB_BIN=/usr/local/bin/fluxdb
USER 10001:10001
CMD ["fluxdb"]
