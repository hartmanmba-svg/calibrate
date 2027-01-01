#!/usr/bin/env bash
# Local cookout board on http://localhost:4000 (3000 is Next.js). Loopback only.
set -euo pipefail
KEY="$HOME/.config/cookout-board.env"
DATA="$HOME/.local/share/cookout"
mkdir -p "$(dirname "$KEY")" "$DATA"
# The key must stay the same for the life of the database.
[ -f "$KEY" ] || (umask 077; echo "COOKOUT_SECRETS_KEY=$(openssl rand -hex 32)" > "$KEY")
set -a; . "$KEY"; set +a
exec cookout board start --host 127.0.0.1 --port 4000 --db "$DATA/board.db"
