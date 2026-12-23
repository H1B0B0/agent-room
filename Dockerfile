FROM node:24-alpine
WORKDIR /app
COPY server.mjs coordination.mjs dashboard.html ./
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=8787 DB_PATH=/data/room.sqlite
EXPOSE 8787
VOLUME ["/data"]
CMD ["node","server.mjs"]
