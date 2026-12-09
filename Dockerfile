
FROM node:22-bookworm-slim

WORKDIR /app

# Install Python and FFmpeg
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Copy package files
COPY package*.json ./

# Install Node dependencies
RUN npm ci

# Copy application
COPY . .

# Render provides PORT dynamically
EXPOSE 10000

CMD ["node", "server.js"]
