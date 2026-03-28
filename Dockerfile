FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --production

COPY src/ ./src/

# Data directory for JSON file storage
RUN mkdir -p /app/data

ENV PORT=3001
ENV DATA_DIR=/app/data
ENV JWT_SECRET=change-this-secret-in-northflank-env

EXPOSE 3001

CMD ["node", "src/server.js"]
