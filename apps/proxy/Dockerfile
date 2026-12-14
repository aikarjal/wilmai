FROM rust:1-bookworm AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --locked --release

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=builder /build/target/release/wilmai-proxy /usr/local/bin/
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/wilmai-proxy"]
