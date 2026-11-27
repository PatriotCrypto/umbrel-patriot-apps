# Dependencies are pure JavaScript, so install them once on the build machine's own
# architecture (no emulation) and copy them into the final image for any platform.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --fetch-retries=5 --fetch-retry-mintimeout=2000

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3989 DATA_DIR=/data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
USER 1000:1000
EXPOSE 3989
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3989/healthz || exit 1
CMD ["node", "server.js"]
