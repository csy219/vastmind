FROM node:22.19.0-bookworm-slim@sha256:4a4884e8a44826194dff92ba316264f392056cbe243dcc9fd3551e71cea02b90
RUN apt-get update && apt-get install -y --no-install-recommends git ripgrep python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY worker.mjs /opt/vastmind/worker.mjs
WORKDIR /workspace
RUN chown node:node /workspace
USER node
ENTRYPOINT ["node", "/opt/vastmind/worker.mjs"]
