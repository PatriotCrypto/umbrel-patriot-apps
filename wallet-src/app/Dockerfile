# syntax=docker/dockerfile:1
# Patriot Wallet. Built for x86-64 (Umbrel Home, Umbrel Pro, PCs) and ARM64 (Raspberry Pi).
ARG TARGETARCH

# ---- BDK wallet library: ready-made wheel on x86-64 ----
FROM public.ecr.aws/docker/library/python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS bdk-amd64
RUN pip install --no-cache-dir --no-deps --target /out bdkpython==3.2.0

# ---- BDK wallet library: compiled from source on ARM64 (there is no ready-made ARM wheel) ----
FROM public.ecr.aws/docker/library/rust:1.92-slim-bookworm@sha256:f1f73538ebe623fd3673a35aff3df358ae1084c64c55646516e5b17b321b6c9b AS bdk-arm64
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch v3.2.0 https://github.com/bitcoindevkit/bdk-python.git /src \
 && cd /src && git submodule update --init --depth 1 \
 && test "$(git -C bdk-ffi rev-parse HEAD)" = "f18b1896142aedfc033d40f6529dde389976eeae"
RUN cd /src/bdk-ffi/bdk-ffi && cargo build --locked --profile release-smaller \
 && cargo run --locked --features uniffi-bindgen --bin uniffi-bindgen generate --library ./target/release-smaller/libbdkffi.so --language python --out-dir /src/src/bdkpython/ --no-format \
 && cp ./target/release-smaller/libbdkffi.so /src/src/bdkpython/libbdkffi.so \
 && mkdir -p /out && cp -r /src/src/bdkpython /out/bdkpython

FROM bdk-${TARGETARCH} AS bdk

# ---- the app ----
FROM public.ecr.aws/docker/library/python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
RUN apt-get update && apt-get install -y --no-install-recommends libusb-1.0-0 libudev1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=bdk /out/ /usr/local/lib/python3.12/site-packages/
COPY server ./server
COPY public ./public
RUN python -c "import bdkpython, hwilib, hid; print('bdk', bdkpython.Network.BITCOIN)"
ENV DATA_DIR=/data PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 3000
CMD ["uvicorn", "server.app:app", "--host", "0.0.0.0", "--port", "3000", "--no-server-header"]
