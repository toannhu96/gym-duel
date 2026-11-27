# Gym Duel: the web app and its scan server in one container.
# Runtime settings (set them in CapRover's App Configs, never in this file):
#   REGISTRAR_KEYPAIR_JSON  contents of the registrar keypair file (required to add cards)
#   ANTHROPIC_API_KEY       Claude key for photo scanning (optional; without it, name search only)
#   ANTHROPIC_WORKSPACE_ID  only for keys not scoped to a workspace
#   RPC_URL                 Solana RPC (default: MagicBlock devnet)
FROM node:22-alpine
WORKDIR /app
COPY gym-duel/anchor/app/package.json gym-duel/anchor/app/yarn.lock ./
RUN yarn install --frozen-lockfile --network-timeout 600000 && yarn cache clean
COPY gym-duel/anchor/app/ ./
RUN npx tsc --noEmit && npx vite build
ENV NODE_ENV=production PORT=80
EXPOSE 80
CMD ["node", "server/index.mjs"]
