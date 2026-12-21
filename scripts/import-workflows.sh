#!/usr/bin/env bash
# Create the n8n account and credentials first: import matches credentials by name.
# --with-test-harness also imports the test-only workflow in tests/workflows.
set -euo pipefail
cd "$(dirname "$0")/.."

files=(workflows/*.json)
[[ "${1:-}" == "--with-test-harness" ]] && files+=(tests/workflows/*.json)

# A running n8n keeps serving the old version, so import while it's stopped.
docker compose stop n8n
for file in "${files[@]}"; do
  docker compose run --rm --no-deps n8n import:workflow --input="/repo/$file"
done
for id in $(sed -n 's/^  "id": "\(.*\)",$/\1/p' "${files[@]}"); do
  docker compose run --rm --no-deps n8n publish:workflow --id="$id"
done
# Import only (the cloud deploy): Cloud Run picks up the new versions when its revision restarts.
if [[ "${APPLYPILOT_IMPORT_ONLY:-}" == "1" ]]; then
  echo "Imported and published. Restart the service that serves the chat."
  exit 0
fi
docker compose up -d n8n

# n8n keeps serving the previously published version until it syncs its
# published-version table, about 10 seconds after startup (n8n 2.46.6).
echo "Waiting for n8n to serve the new versions..."
stale="select count(*) from workflow_entity w join workflow_published_version p on p.\"workflowId\" = w.id
  where p.\"publishedVersionId\" <> w.\"activeVersionId\""
until [ "$(docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c "$1"' sh "$stale")" = "0" ]; do
  sleep 2
done
echo "Ready: http://localhost:5678"
