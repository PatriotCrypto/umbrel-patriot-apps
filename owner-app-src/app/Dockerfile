FROM node:22-alpine
# su-exec: drop to an unprivileged user after fixing the data folder. poppler-utils: pdftotext, used to index PDFs locally for search.
RUN apk add --no-cache su-exec poppler-utils
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js ./
COPY lib ./lib
COPY routes ./routes
COPY public ./public
ENV PORT=3000 DATA_DIR=/data NODE_NO_WARNINGS=1
EXPOSE 3000
# Umbrel creates the data folder as root: fix ownership, then run the app unprivileged.
CMD ["sh", "-c", "mkdir -p /data && chown -R node:node /data && exec su-exec node node server.js"]
