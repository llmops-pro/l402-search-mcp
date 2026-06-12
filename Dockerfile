# Glama/introspection Dockerfile — builds from source, no secrets needed
# (this server holds no keys at all).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npx tsup src/index.ts --format esm --target node20 --clean --shims

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY package.json README.md LICENSE ./
CMD ["node", "dist/index.js"]
