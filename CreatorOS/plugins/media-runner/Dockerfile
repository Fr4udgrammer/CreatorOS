FROM node:22-alpine AS prod

RUN apk add --no-cache \
      chromium \
      nss \
      freetype \
      harfbuzz \
      ca-certificates \
      fontconfig \
      ttf-dejavu \
      ttf-liberation \
      font-noto \
      ffmpeg \
      yt-dlp \
      espeak-ng \
      python3 \
      py3-pip \
      tzdata \
 && python3 -m venv /opt/tts-venv \
 && /opt/tts-venv/bin/pip install --no-cache-dir --upgrade pip edge-tts \
 && fc-cache -fv \
 && addgroup -S runner && adduser -S -G runner runner

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY tts.py ai_stage.mjs stage_actors.mjs cartoon_stage.mjs template.mjs renderer.mjs server.mjs ./

RUN mkdir -p /data/renders /tmp/chrome-cache \
 && chown -R runner:runner /app /data/renders /tmp/chrome-cache

USER runner

ENV PORT=9100 \
    RENDER_ARTIFACTS_DIR=/data/renders \
    CHROME_PATH=/usr/bin/chromium-browser \
    TTS_PYTHON=/opt/tts-venv/bin/python \
    PUPPETEER_SKIP_DOWNLOAD=true

EXPOSE 9100

HEALTHCHECK --interval=15s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:9100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
