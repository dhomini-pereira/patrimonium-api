FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/shared/database/schema.sql ./dist/shared/database/schema.sql
COPY --from=build /app/src/shared/database/migrations ./dist/shared/database/migrations
USER node
EXPOSE 3333
CMD ["node", "dist/server.js"]
