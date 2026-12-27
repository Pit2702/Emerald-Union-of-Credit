FROM node:24-alpine AS build
WORKDIR /app
COPY core/package.json core/package-lock.json ./
RUN npm ci
COPY core/tsconfig.json ./
COPY core/src ./src
COPY core/scripts ./scripts
COPY core/test ./test
COPY core/web ./web
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web ./web
COPY package.json ./
EXPOSE 3000
USER node
CMD ["node", "dist/src/server.js"]
