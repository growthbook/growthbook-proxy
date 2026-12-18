ARG NODE_MAJOR=26

# Build the GrowthBook Proxy app
FROM node:${NODE_MAJOR}-slim
WORKDIR /usr/local/src/app

RUN apt-get update && apt-get -y upgrade
# Install ca-certificates
RUN apt-get install -y ca-certificates && \
  apt-get clean && \
  rm -rf /var/lib/apt/lists/*

# Node 25+ no longer bundles corepack
RUN npm install -g pnpm@10.33.0

# Copy over minimum files to install dependencies
COPY package.json ./package.json
COPY pnpm-lock.yaml ./pnpm-lock.yaml
COPY pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY .npmrc ./.npmrc
COPY packages/apps/proxy/package.json ./packages/apps/proxy/package.json
# Pnpm install with dev dependencies
RUN pnpm install --frozen-lockfile --no-optional

# Build the proxy app and do a clean install with only production dependencies
COPY packages ./packages
RUN \
  pnpm build:proxy \
  && pnpm deploy --filter=@growthbook/proxy --prod /app/pruned


# Ship on a distroless Docker Hardened Image: continuously patched, no shell, no
# package manager, non-root uid 1000. ca-certificates ship in the base, so the
# stock apt-upgrade + ca-certificates install is gone. Building from source
# requires `docker login dhi.io` (free DHI Community tier); pulling needs no login.
FROM dhi.io/node:${NODE_MAJOR}-debian13
WORKDIR /app


COPY --from=0 /app/pruned/node_modules ./node_modules
COPY --from=0 /app/pruned/package.json ./package.json
COPY --from=0 /usr/local/src/app/packages/apps/proxy/dist ./dist
# Directory with build info (git commit sha, build date)
COPY buildinfo* ./buildinfo

# yarn/pnpm shim: neither is shipped here, but deploy configs still override the CMD with `<pm> start:with-tracing`.
COPY --chmod=755 bin/start-shim /usr/local/bin/yarn
COPY --chmod=755 bin/start-shim /usr/local/bin/pnpm
# pm2 is gone (AGPL), but deploy configs may pin the old `node node_modules/pm2/bin/pm2-runtime start dist/index.js` CMD.
COPY --chmod=755 bin/start-shim ./node_modules/pm2/bin/pm2-runtime

EXPOSE 3300
CMD ["node", "dist/index.js"]
