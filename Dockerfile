FROM node:24-bookworm-slim
WORKDIR /app
ENV ROOM_DIR=/data HOST=0.0.0.0 PORT=8787
RUN mkdir /data && chown node:node /data && chmod 700 /data
COPY server.mjs store.mjs work.mjs actions.mjs assertion.mjs admin.mjs ./
COPY web/ ./web/
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
