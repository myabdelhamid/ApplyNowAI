#!/usr/bin/env bash
# Deploys the public demo: imports the workflows into Neon, then rolls a new Cloud Run
# revision (a running n8n keeps serving the old versions until it restarts), then checks it.
# Needs: docker, gcloud logged in, deploy/cloud/.env.cloud. Setup: docs/deploy-cloud-run.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

env_file=deploy/cloud/.env.cloud
[[ -f "$env_file" ]] || { echo "Missing $env_file (copy it from .env.cloud.example)." >&2; exit 1; }
set -a; . "$env_file"; set +a
for name in DB_POSTGRESDB_HOST DB_POSTGRESDB_DATABASE DB_POSTGRESDB_USER APPLYPILOT_GCP_PROJECT; do
  [[ -n "${!name:-}" ]] || { echo "$name is empty in $env_file." >&2; exit 1; }
done

project="$APPLYPILOT_GCP_PROJECT"
region="${GCP_REGION:-europe-west1}"
service=applynowai-n8n
limit="${APPLYPILOT_DAILY_MESSAGE_LIMIT:-30}"
number=$(gcloud projects describe "$project" --format='value(projectNumber)')
url="https://$service-$number.$region.run.app"

echo "== Importing workflows into Neon"
COMPOSE_FILE=deploy/cloud/admin.compose.yml APPLYPILOT_IMPORT_ONLY=1 ./scripts/import-workflows.sh

echo "== Deploying $service to Cloud Run ($region)"
env_vars=(
  DB_TYPE=postgresdb
  "DB_POSTGRESDB_HOST=$DB_POSTGRESDB_HOST"
  "DB_POSTGRESDB_DATABASE=$DB_POSTGRESDB_DATABASE"
  "DB_POSTGRESDB_USER=$DB_POSTGRESDB_USER"
  DB_POSTGRESDB_PORT=5432
  DB_POSTGRESDB_SSL_ENABLED=true
  N8N_PORT=5678
  N8N_PROTOCOL=https
  N8N_PROXY_HOPS=1
  # Cloud Run reserves /healthz.
  N8N_ENDPOINT_HEALTH=health
  # Only the chat is public. Admin work happens in deploy/cloud/admin.compose.yml.
  N8N_DISABLE_UI=true
  "WEBHOOK_URL=$url/"
  "N8N_WEBHOOK_URL=$url/"
  GENERIC_TIMEZONE=UTC
  # Neon's free plan has 1 GB: keep only failed executions, for 3 days.
  EXECUTIONS_DATA_SAVE_ON_SUCCESS=none
  EXECUTIONS_DATA_PRUNE=true
  EXECUTIONS_DATA_MAX_AGE=72
  N8N_BLOCK_ENV_ACCESS_IN_NODE=false
  "APPLYPILOT_GCP_PROJECT=$project"
  APPLYPILOT_MODEL_CHEAP=gemini-3.5-flash-lite
  APPLYPILOT_MODEL_STRONG=gemini-3.8-flash
  APPLYPILOT_EMBEDDING_MODEL=gemini-embedding-001
  APPLYPILOT_PUBLIC_DEMO=true
  "APPLYPILOT_DAILY_MESSAGE_LIMIT=$limit"
  # A new value every deploy, so Cloud Run always starts a fresh revision.
  "APPLYPILOT_DEPLOYED_AT=$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)"
)
joined=$(printf '%s\n' "${env_vars[@]}" | paste -sd, -)

# The startup probe holds traffic until n8n is ready. Without it, the first visitor after a quiet
# period gets n8n's "starting up" page and the message is lost.
gcloud run deploy "$service" \
  --project="$project" \
  --region="$region" \
  --image=docker.io/n8nio/n8n:2.46.6 \
  --service-account="applynowai-run@$project.iam.gserviceaccount.com" \
  --allow-unauthenticated \
  --port=5678 \
  --cpu=1 \
  --memory=2Gi \
  --no-cpu-throttling \
  --min-instances=0 \
  --max-instances=1 \
  --timeout=900 \
  --startup-probe=httpGet.path=/health/readiness,initialDelaySeconds=5,periodSeconds=5,timeoutSeconds=3,failureThreshold=48 \
  --set-env-vars="$joined" \
  --set-secrets="DB_POSTGRESDB_PASSWORD=applynowai-db-password:latest,N8N_ENCRYPTION_KEY=applynowai-encryption-key:latest" \
  --quiet

echo "== Checking $url"
chat="$url/webhook/applypilot-chat/chat"
# Right after a rollout n8n can answer once and then briefly return 503, so wait for 3 answers in a row.
streak=0
for _ in $(seq 1 60); do
  if curl -sf -o /dev/null --max-time 20 "$chat"; then streak=$((streak + 1)); else streak=0; fi
  [[ $streak -ge 3 ]] && break
  sleep 5
done
[[ $streak -ge 3 ]] || { echo "The chat page didn't answer 3 times in a row within 5 minutes." >&2; exit 1; }

# The owner exists (created in the admin n8n), so nobody can claim this instance.
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST "$url/rest/owner/setup" -H 'content-type: application/json' -d '{}')
[[ "$code" != 200 ]] || { echo "Owner setup is open on $url. Create the owner in the admin n8n first." >&2; exit 1; }

echo "Deployed. Chat: $chat"
