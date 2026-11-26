FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY vite.config.js index.html ./
COPY src ./src
COPY static ./static
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/public ./public
COPY server ./server
RUN mkdir -p data uploads/public && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
