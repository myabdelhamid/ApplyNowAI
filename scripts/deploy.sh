#!/usr/bin/env bash
# Runs on the server, started by GitHub Actions after the tests pass.
# The deploy key's forced command in ~/.ssh/authorized_keys pulls main, then runs this.
# SSH passes what GitHub asked for in SSH_ORIGINAL_COMMAND: the commit that was tested.
set -euo pipefail
cd "$(dirname "$0")/.."

commit="${SSH_ORIGINAL_COMMAND:-}"
if [[ ! "$commit" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full commit ID." >&2
  exit 1
fi
if ! git merge-base --is-ancestor "$commit" origin/main; then
  echo "Commit $commit isn't on main." >&2
  exit 1
fi

# The pull may have brought a newer commit that isn't tested yet, so go to the tested one.
# --keep stops instead of overwriting files edited on the server.
git reset --keep "$commit"

./scripts/import-workflows.sh

# n8n registers its webhooks a few seconds after it starts.
for _ in $(seq 1 30); do
  if curl -sf -o /dev/null --max-time 5 http://localhost:5678/webhook/applypilot-chat/chat; then
    echo "Deployed $commit"
    exit 0
  fi
  sleep 2
done
echo "The chat page didn't answer after the deploy." >&2
exit 1
