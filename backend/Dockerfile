FROM node:22-bookworm-slim
# Native API stays on loopback; inside the container nginx must reach this service.
ENV NODE_ENV=production BIND_HOST=0.0.0.0
WORKDIR /srv/api
COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node src ./src
USER node
EXPOSE 4000
CMD ["node", "src/server.js"]
