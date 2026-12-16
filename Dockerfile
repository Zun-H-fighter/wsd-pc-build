# 1단계: 화면 빌드
FROM node:24-alpine AS client
WORKDIR /client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# 2단계: 서버 (운영 의존성만) + 빌드된 화면
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY scripts ./scripts
COPY --from=client /client/dist ./client/dist
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
