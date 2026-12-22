#!/usr/bin/env bash
# Deploys the public demo: pushes the PDF service's image, updates the Neon tables, imports the
# workflows, then rolls a new Cloud Run revision (a running n8n keeps serving the old versions
# until it restarts), then checks it.
# Needs: docker, gcloud logged in, deploy/cloud/.env.cloud. Setup: docs/deploy-cloud-run.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

env_file=deploy/cloud/.env.cloud
[[ -f "$env_file" ]] || { echo "Missing $env_file (copy it from .env.cloud.example)." >&2; exit 1; }
set -a; . "$env_file"; set +a
for name in DB_POSTGRESDB_HOST DB_POSTGRESDB_DATABASE DB_POSTGRESDB_USER DB_POSTGRESDB_PASSWORD APPLYPILOT_GCP_PROJECT; do
  [[ -n "${!name:-}" ]] || { echo "$name is empty in $env_file." >&2; exit 1; }
done

project="$APPLYPILOT_GCP_PROJECT"
region="${GCP_REGION:-europe-west1}"
service=applynowai-n8n
limit="${APPLYPILOT_DAILY_MESSAGE_LIMIT:-30}"
number=$(gcloud projects describe "$project" --format='value(projectNumber)')
url="https://$service-$number.$region.run.app"

renderer_image="$region-docker.pkg.dev/$project/applynowai/cv-renderer:$(git rev-parse --short HEAD)"

# psql on Neon. The password goes through the environment, so it isn't in the process list.
neon() {
  PGPASSWORD="$DB_POSTGRESDB_PASSWORD" docker run --rm -i -e PGPASSWORD postgres:17 \
    psql "host=$DB_POSTGRESDB_HOST dbname=$DB_POSTGRESDB_DATABASE user=$DB_POSTGRESDB_USER sslmode=require" \
    -q -v ON_ERROR_STOP=1 "$@"
}

# First, because it changes nothing that is live. Cloud Run needs linux/amd64.
echo "== Building and pushing the PDF service"
docker buildx build --platform=linux/amd64 --provenance=false --push --tag="$renderer_image" cv-renderer

# Before the import: the new workflows read these tables. Every migration is safe to run again.
echo "== Updating the Neon tables"
for file in sql/migrations/*.sql; do
  neon --single-transaction < "$file"
done

echo "== Importing workflows into Neon"
COMPOSE_FILE=deploy/cloud/admin.compose.yml APPLYPILOT_IMPORT_ONLY=1 ./scripts/import-workflows.sh

echo "== Deploying $service to Cloud Run ($region)"
# The whole service in one file. "gcloud run deploy --container" can't do this: it would add a second
# n8n beside the running one, which has no container name.
# It holds the project ID, so it is a temporary file. The passwords stay in Secret Manager.
service_file=$(mktemp)
trap 'rm -f "$service_file"' EXIT
cat > "$service_file" <<YAML
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: $service
  labels:
    cloud.googleapis.com/location: $region
  annotations:
    run.googleapis.com/ingress: all
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/minScale: "0"
        autoscaling.knative.dev/maxScale: "1"
        run.googleapis.com/cpu-throttling: "false"
        run.googleapis.com/startup-cpu-boost: "true"
        # n8n starts once the PDF service answers.
        run.googleapis.com/container-dependencies: '{"n8n":["cv-renderer"]}'
    spec:
      serviceAccountName: applynowai-run@$project.iam.gserviceaccount.com
      containerConcurrency: 80
      timeoutSeconds: 900
      containers:
        - name: n8n
          image: docker.io/n8nio/n8n:2.46.6
          # The only container with a port here, so the only one the internet can reach.
          ports:
            - containerPort: 5678
          resources:
            limits: { cpu: "1", memory: 2Gi }
          # Holds traffic until n8n is ready. Without it, the first visitor after a quiet period
          # gets n8n's "starting up" page and the message is lost.
          startupProbe:
            httpGet: { path: /health/readiness, port: 5678 }
            initialDelaySeconds: 5
            periodSeconds: 5
            timeoutSeconds: 3
            failureThreshold: 48
          env:
            - { name: DB_TYPE, value: postgresdb }
            - { name: DB_POSTGRESDB_HOST, value: "$DB_POSTGRESDB_HOST" }
            - { name: DB_POSTGRESDB_DATABASE, value: "$DB_POSTGRESDB_DATABASE" }
            - { name: DB_POSTGRESDB_USER, value: "$DB_POSTGRESDB_USER" }
            - { name: DB_POSTGRESDB_PORT, value: "5432" }
            - { name: DB_POSTGRESDB_SSL_ENABLED, value: "true" }
            - name: DB_POSTGRESDB_PASSWORD
              valueFrom: { secretKeyRef: { name: applynowai-db-password, key: latest } }
            - name: N8N_ENCRYPTION_KEY
              valueFrom: { secretKeyRef: { name: applynowai-encryption-key, key: latest } }
            - { name: N8N_PORT, value: "5678" }
            - { name: N8N_PROTOCOL, value: https }
            - { name: N8N_PROXY_HOPS, value: "1" }
            # Cloud Run reserves /healthz.
            - { name: N8N_ENDPOINT_HEALTH, value: health }
            # Only the chat is public. Admin work happens in deploy/cloud/admin.compose.yml.
            - { name: N8N_DISABLE_UI, value: "true" }
            # CV download links start with this address too.
            - { name: WEBHOOK_URL, value: "$url/" }
            - { name: N8N_WEBHOOK_URL, value: "$url/" }
            - { name: GENERIC_TIMEZONE, value: UTC }
            # Neon's free plan has 1 GB: keep only failed executions, for 3 days.
            - { name: EXECUTIONS_DATA_SAVE_ON_SUCCESS, value: none }
            - { name: EXECUTIONS_DATA_PRUNE, value: "true" }
            - { name: EXECUTIONS_DATA_MAX_AGE, value: "72" }
            - { name: N8N_BLOCK_ENV_ACCESS_IN_NODE, value: "false" }
            - { name: APPLYPILOT_GCP_PROJECT, value: "$project" }
            - { name: APPLYPILOT_MODEL_CHEAP, value: gemini-3.5-flash-lite }
            - { name: APPLYPILOT_MODEL_STRONG, value: gemini-3.8-flash }
            - { name: APPLYPILOT_EMBEDDING_MODEL, value: gemini-embedding-001 }
            # Containers of one instance share localhost.
            - { name: APPLYPILOT_CV_RENDERER_URL, value: "http://localhost:8080" }
            - { name: APPLYPILOT_PUBLIC_DEMO, value: "true" }
            - { name: APPLYPILOT_DAILY_MESSAGE_LIMIT, value: "$limit" }
            # A new value every deploy, so Cloud Run always starts a fresh revision.
            - { name: APPLYPILOT_DEPLOYED_AT, value: "$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)" }
        - name: cv-renderer
          image: $renderer_image
          resources:
            limits: { cpu: "1", memory: 512Mi }
          startupProbe:
            httpGet: { path: /health, port: 8080 }
            periodSeconds: 1
            timeoutSeconds: 1
            failureThreshold: 60
  # Also after a rollback pinned an older revision.
  traffic:
    - { latestRevision: true, percent: 100 }
YAML

gcloud run services replace "$service_file" --project="$project" --region="$region" --quiet
# The chat is for everyone.
gcloud run services add-iam-policy-binding "$service" --project="$project" --region="$region" \
  --member=allUsers --role=roles/run.invoker --quiet > /dev/null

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

# An unknown CV link gets workflow 43's own answer only if that workflow is live and its tables exist.
answer=$(curl -s --max-time 30 "$url/webhook/applypilot-cv?id=00000000-0000-0000-0000-000000000000" || true)
[[ "$answer" == *"This CV is not here"* ]] || { echo "CV download links don't work: the check got an unexpected answer." >&2; exit 1; }

echo "Deployed. Chat: $chat"
if [[ "$(neon -tA -c 'select count(*) from cv_master' < /dev/null)" == 0 ]]; then
  echo "\"Tailor my CV\" isn't ready yet: run 00 Ingest Profile in the admin n8n once (docs/deploy-cloud-run.md)."
fi
