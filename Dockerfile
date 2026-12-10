FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS sketch
WORKDIR /app/sketch
COPY sketch/package.json sketch/package-lock.json ./
RUN npm ci
COPY sketch/ ./
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache chromium ffmpeg font-dejavu font-noto font-noto-arabic font-noto-emoji fontconfig \
    && fc-cache -f
WORKDIR /app
ENV NODE_ENV=production
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./server/
COPY --from=web /app/web/dist ./web/dist
COPY --from=sketch /app/sketch/dist ./sketch/dist
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
