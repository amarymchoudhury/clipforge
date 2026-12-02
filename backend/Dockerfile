# Build from the REPOSITORY ROOT so the shared/ folder is included:
#   docker build -f backend/Dockerfile -t clipforge-backend .
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_BREAK_SYSTEM_PACKAGES=1 \
    NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg python3 python3-pip ca-certificates fontconfig \
      fonts-montserrat fonts-roboto fonts-open-sans fonts-noto-core fonts-liberation fonts-dejavu-core \
    && pip3 install --no-cache-dir opencv-python-headless yt-dlp \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY shared ./shared
COPY backend/package.json backend/package-lock.json* ./backend/
WORKDIR /app/backend
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY backend/src ./src
COPY backend/scripts ./scripts

ENV WORK_DIR=/data/work PORT=8080
RUN mkdir -p /data/work && chown -R node:node /data /app
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--experimental-strip-types", "--no-warnings", "src/server.ts"]
