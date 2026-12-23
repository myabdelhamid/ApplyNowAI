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

# Build first: if this fails, the running app hasn't changed yet.
docker compose up -d --build --wait postgres cv-renderer

# Reads SQL from stdin and stops at the first error.
sql() {
  docker compose exec -T postgres sh -c 'psql -q -t -A -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
}

# Every migration is safe to run again, so there's no list of finished ones.
for file in sql/migrations/*.sql; do
  echo "Database update: $file"
  sql < "$file"
done

./scripts/import-workflows.sh

# Only when no profile is stored, because it takes a few minutes and calls Gemini.
# After a change in data/profile, run 00 Ingest Profile by hand.
stored="$(sql <<< "SELECT EXISTS (SELECT 1 FROM profile_docs WHERE source = 'file') AND EXISTS (SELECT 1 FROM cv_master);")"
if [[ "$stored" != "t" ]]; then
  echo "Loading the profile..."
  # The output has the CV in it, and the GitHub log can be public, so it isn't printed.
  result="$(docker compose run --rm --no-deps -T n8n execute --id=apIngestProfile0 2>&1 < /dev/null)" || true
  if ! grep -q '"tailored_cv_ready": true' <<< "$result"; then
    echo "The profile didn't load. Run 00 Ingest Profile in n8n, or run this deploy again." >&2
    exit 1
  fi
fi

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
