FROM rust:1-alpine AS builder
RUN apk add --no-cache gcc musl-dev
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --locked --release

FROM scratch
WORKDIR /app
COPY --from=builder /build/target/release/wilmai-proxy /usr/local/bin/
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/wilmai-proxy"]
