#!/usr/bin/env bash
# Deploy Gym Duel to devnet and configure it.
#
#   ./scripts/deploy-devnet.sh <deployer-keypair.json> <registrar-keypair.json> [fee-wallet-address]
#
# The deployer pays for the deploy: keep about 6.5 devnet SOL in it (the
# program costs about 3.1 SOL of rent and the upload needs the same again
# temporarily, which is refunded). The registrar is the scan server's key.
# The fee wallet defaults to the deployer.
set -euo pipefail

DEPLOYER=${1:?deployer keypair path}
REGISTRAR=${2:?registrar keypair path}
RPC=${RPC_URL:-https://api.devnet.solana.com}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
FEE_WALLET=${3:-$(solana-keygen pubkey "$DEPLOYER")}

[ -f "$REGISTRAR" ] || solana-keygen new --no-bip39-passphrase --silent -o "$REGISTRAR"

echo "Deployer:  $(solana-keygen pubkey "$DEPLOYER") ($(solana balance -k "$DEPLOYER" -u "$RPC"))"
echo "Registrar: $(solana-keygen pubkey "$REGISTRAR")"
echo "Fee wallet: $FEE_WALLET"

solana program deploy "$ROOT/target/deploy/gym_duel.so" \
  --program-id "$ROOT/target/deploy/gym_duel-keypair.json" \
  --keypair "$DEPLOYER" --url "$RPC" ${DEPLOY_FLAGS:-}

(cd "$ROOT/app" && RPC_URL="$RPC" node scripts/init-config.mjs \
  "$DEPLOYER" "$(solana-keygen pubkey "$REGISTRAR")" "$FEE_WALLET")

echo
echo "Done. Start the scan server with:"
echo "  cd app && REGISTRAR_KEYPAIR=$REGISTRAR yarn server"
