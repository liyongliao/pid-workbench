FROM debian:bookworm-slim AS dwg-tools
RUN apt-get update && apt-get install -y --no-install-recommends build-essential ca-certificates curl xz-utils
RUN apt-get install -y --no-install-recommends pkg-config python3
WORKDIR /src
RUN curl -fsSL --retry 3 https://ftp.gnu.org/gnu/libredwg/libredwg-0.15.tar.xz -o libredwg.tar.xz && echo '0be320387464f1ef272cd0fdfe89ef3cebe2f9e01de53371a98e4baf6e7784ac  libredwg.tar.xz' | sha256sum -c - && tar -xJf libredwg.tar.xz --strip-components=1 && ./configure --disable-bindings --disable-docs --disable-shared CFLAGS=-O1 && make -C src -j3 && make -C programs -j2 dwg2dxf dxf2dwg && strip programs/dwg2dxf programs/dxf2dwg

FROM mcr.microsoft.com/dotnet/sdk:8.0-bookworm-slim AS nwd-tools
RUN dotnet tool install NwcIO.Cli --version 0.17.0 --tool-path /opt/nwd
FROM mcr.microsoft.com/dotnet/runtime:8.0-bookworm-slim AS nwd-runtime
FROM scratch AS wheels
FROM python:3.13-slim-bookworm AS cad
ENV PYTHONUNBUFFERED=1 PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1 PID_VAULT=/vault PID_PORT=8765 HOME=/home/workbench
WORKDIR /opt/workbench
COPY cad-workbench/requirements.txt .
RUN --mount=from=wheels,target=/wheels if ls /wheels/*.whl >/dev/null 2>&1; then pip install --no-cache-dir --no-index --find-links=/wheels -r requirements.txt; else pip install --no-cache-dir -r requirements.txt; fi
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends libicu72 libssl3 libgl1 libegl1 libfontconfig1 libxkbcommon0 libdbus-1-3 libxcb-cursor0 libxkbcommon-x11-0 fonts-noto-cjk xvfb xauth libopengl0 libglib2.0-0 libxcb-keysyms1 libxcb-icccm4 libxcb-xinerama0 libxcb-randr0 && rm -rf /var/lib/apt/lists/*
RUN groupadd -g 1000 workbench && useradd -m -u 1000 -g 1000 workbench && install -d -o workbench -g workbench /vault
COPY --from=nwd-tools /opt/nwd /opt/nwd
COPY --from=nwd-runtime /usr/share/dotnet /usr/share/dotnet
COPY --from=dwg-tools /src/programs/dwg2dxf /src/programs/dxf2dwg /usr/local/bin/
COPY --from=dwg-tools /src/libredwg.tar.xz /src/COPYING /usr/share/doc/libredwg/
ENV DOTNET_ROOT=/usr/share/dotnet PID_NWD_CONVERTER=/opt/nwd/nwcio PID_CAD_FONT=/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
COPY --chmod=755 docker/oda-headless.sh /usr/local/bin/pid-oda-headless
COPY cad-workbench/ ./
USER 1000:1000
VOLUME /vault
EXPOSE 8765
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s CMD python service.py --health
CMD ["python", "service.py"]
