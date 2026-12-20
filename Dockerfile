
# ==========================================
# Stage 1: Install dependencies
# ==========================================
FROM node:22-alpine AS dependencies

WORKDIR /app

COPY package*.json ./

RUN npm ci


# ==========================================
# Stage 2: Production image
# ==========================================
FROM node:22-alpine AS production

ENV NODE_ENV=production

WORKDIR /app

# Install production dependencies only
COPY package*.json ./

RUN npm ci --omit=dev && npm cache clean --force

# Copy application source
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .

# Run as non-root user
USER node

# Application port
EXPOSE 5000

# Start application
CMD ["npm","start"]
