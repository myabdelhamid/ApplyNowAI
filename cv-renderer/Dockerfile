FROM node:22-bookworm-slim

ARG TARGETARCH
RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl poppler-utils; \
    case "$TARGETARCH" in \
      amd64) target=x86_64-unknown-linux-musl; sum=8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7 ;; \
      arm64) target=aarch64-unknown-linux-musl; sum=b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8 ;; \
      *) echo "unsupported architecture: $TARGETARCH"; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/tectonic.tar.gz "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%400.17.0/tectonic-0.17.0-$target.tar.gz"; \
    echo "$sum  /tmp/tectonic.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/tectonic.tar.gz -C /usr/local/bin tectonic; \
    rm /tmp/tectonic.tar.gz; \
    apt-get purge -y curl; \
    apt-get autoremove -y; \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY template.js fit.js server.js warmup.js ./

# A fixed path: the files stored below must be found even when the platform changes HOME.
ENV TECTONIC_CACHE_DIR=/home/node/.cache/tectonic
USER node
RUN node warmup.js

EXPOSE 8080
CMD ["node", "server.js"]
