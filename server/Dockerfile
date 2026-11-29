# Servidor do Sonora (constrói a partir da raiz do repositório: a tela é a mesma do app Android)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=4600 MUSIC_DIR=/music DATA_DIR=/data
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/server.js ./
COPY app/src/main/assets/web ./public
# usuário 1000 = mesmo dono dos arquivos do Umbrel, assim o upload consegue gravar na pasta de músicas
RUN mkdir -p /music /data && chown -R node:node /music /data
USER node
EXPOSE 4600
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:4600/api/auth >/dev/null || exit 1
CMD ["node", "server.js"]
