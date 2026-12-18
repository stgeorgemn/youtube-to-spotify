# syntax=docker/dockerfile:1

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        gnupg \
        unzip \
        python3 \
        ffmpeg \
        fonts-liberation \
        libgtk-3-0t64 \
        libnss3 \
        libnspr4 \
        libatk1.0-0t64 \
        libatk-bridge2.0-0t64 \
        libcups2t64 \
        libdrm2 \
        libxkbcommon0 \
        libxcomposite1 \
        libxdamage1 \
        libxfixes3 \
        libxrandr2 \
        libgbm1 \
        libasound2t64 \
        libpango-1.0-0 \
        libcairo2 \
        libx11-6 \
        libxcb1 \
        libxext6 \
        libxss1 \
        libglib2.0-0t64 \
        libdbus-1-3 \
        libatspi2.0-0t64 \
        libxshmfence1 \
        libxcursor1 \
        libxi6 \
        libxrender1 \
        libxtst6 \
        libx11-xcb1 \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

# Install Node.js 22 LTS
RUN mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
        | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
        > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

# yt-dlp uses Deno as JavaScript runtime to decode YouTube signatures
RUN curl -fsSL https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip \
        -o /tmp/deno.zip \
    && unzip -q /tmp/deno.zip -d /usr/local/bin \
    && rm /tmp/deno.zip \
    && chmod +x /usr/local/bin/deno \
    && deno --version

WORKDIR /app

# Keep the Puppeteer browser outside /github/home, because GitHub Actions mounts a volume there at runtime
ENV PUPPETEER_CACHE_DIR=/opt/puppeteer

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund \
    && npx puppeteer browsers install chrome

COPY src src
COPY entrypoint.sh episode.json ./
RUN chmod +x /app/entrypoint.sh

ENV LC_ALL=C.UTF-8

ENTRYPOINT ["/app/entrypoint.sh"]
