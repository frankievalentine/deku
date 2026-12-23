FROM oven/bun:1.5.0-alpine
WORKDIR /app
COPY package.json Procfile release.json ./
COPY src ./src
EXPOSE 3000
CMD ["bun", "src/web.ts"]
