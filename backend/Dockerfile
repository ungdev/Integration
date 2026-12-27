FROM node:24-slim

WORKDIR /app

# Install system dependencies (including PostgreSQL client, and OpenSSL for Prisma)
RUN apt-get update && apt-get install -y openssl postgresql-client && apt-get clean && rm -rf /var/lib/apt/lists/*

RUN corepack enable

# Copy package files and install dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Copy the rest of the application files
COPY . .

# Expose the port your app runs on
EXPOSE 4001

# Copy and use custom entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
