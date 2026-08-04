FROM node:20-alpine

ENV NODE_ENV=production \
    TZ=UTC \
    DATA_DIR=/data

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

RUN mkdir -p /data && chown -R node:node /data
VOLUME /data

EXPOSE 3000

HEALTHCHECK --interval=1m --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O- http://127.0.0.1:3000/health || exit 1

USER node
CMD ["node", "src/index.js"]
