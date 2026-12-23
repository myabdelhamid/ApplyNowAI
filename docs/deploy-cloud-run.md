# Public demo on Google Cloud Run

The public demo runs n8n on Google Cloud Run and keeps its data in a free Neon Postgres database. Cloud Run starts n8n when someone chats and stops it when nobody does, so a quiet month costs nothing to host.

```text
website (Cloudflare Pages) ──chat──▶ n8n on Cloud Run ──▶ Neon Postgres
                                          │
                                          └──▶ Gemini on Vertex AI, Tavily
admin n8n on your laptop (port 5679) ──▶ the same Neon database
```

- **Only the chat is public.** The n8n editor is turned off on Cloud Run (`N8N_DISABLE_UI=true`). You manage workflows, credentials and the profile from an admin n8n on your laptop, connected to the same database.
- **Demo rules:** visitors use the fictional John Doe profile, `approve` stores nothing, and a daily cap counts every message from every visitor (`APPLYPILOT_DAILY_MESSAGE_LIMIT`, default `30`, per UTC day).
- **No Google Sheet:** the public demo doesn't log applications.
- **No PDF yet:** this setup doesn't include the `cv-renderer` service, so `Tailor my CV` replies that it couldn't make the CV. The fit, the questions, the letter and the interview prep work. `DESIGN.md` says to publish the website only once the PDF works.

## What it costs

| Piece | Cost |
| --- | --- |
| Cloud Run | Free within the monthly free amount (Tier 1 regions: 240,000 vCPU-seconds and 450,000 GiB-seconds with CPU always on). n8n keeps running for a while after the last message, and that time counts too. |
| Neon | Free plan: 1 GB of storage. Only failed executions are kept, for 3 days. |
| Secret Manager | Free for two secrets at this usage |
| Gemini | Paid for every message. The daily cap limits the worst case to cap × cost per message × 30 a month. |

Check current prices on the [Cloud Run pricing](https://cloud.google.com/run/pricing) and [Neon plans](https://neon.com/docs/introduction/plans) pages.

## Setup (about 1 hour, once)

### 1. Database and admin n8n

1. Create a free Neon project in AWS `eu-central-1`. Copy the **direct** connection details (no `-pooler` in the host) into `deploy/cloud/.env.cloud`, starting from `deploy/cloud/.env.cloud.example`. Set a new `N8N_ENCRYPTION_KEY` from `openssl rand -hex 32` and never change it.
2. Create the tables:

   ```bash
   set -a; . deploy/cloud/.env.cloud; set +a; docker run --rm -i -e PGPASSWORD="$DB_POSTGRESDB_PASSWORD" postgres:17 psql "host=$DB_POSTGRESDB_HOST dbname=$DB_POSTGRESDB_DATABASE user=$DB_POSTGRESDB_USER sslmode=require" -v ON_ERROR_STOP=1 < sql/init.sql
   ```

3. Start the admin n8n with `docker compose -f deploy/cloud/admin.compose.yml up -d` and open http://localhost:5679.
4. Create the owner account with a strong password. **Do this before the first deploy:** a public n8n without an owner could be claimed by anyone.
5. Create the credentials `ApplyPilot Postgres` (SSL **Require**), `ApplyPilot Vertex` and `ApplyPilot Tavily`, as in the README.
6. Import the workflows: `COMPOSE_FILE=deploy/cloud/admin.compose.yml APPLYPILOT_IMPORT_ONLY=1 ./scripts/import-workflows.sh`
7. Start the admin n8n again, run **00 Ingest Profile**, then stop it: `docker compose -f deploy/cloud/admin.compose.yml down`

### 2. Google Cloud

Run these in the project folder, signed in with `gcloud auth login`. Every command names the project from `deploy/cloud/.env.cloud`, because `gcloud`'s default project may be a different one.

```bash
set -a; . deploy/cloud/.env.cloud; set +a; P="$APPLYPILOT_GCP_PROJECT"
```

```bash
gcloud services enable --project="$P" run.googleapis.com secretmanager.googleapis.com iam.googleapis.com cloudresourcemanager.googleapis.com
```

Store the two secrets without printing them:

```bash
printf %s "$DB_POSTGRESDB_PASSWORD" | gcloud secrets create applynowai-db-password --project="$P" --data-file=-
printf %s "$N8N_ENCRYPTION_KEY" | gcloud secrets create applynowai-encryption-key --project="$P" --data-file=-
```

Create the service account n8n runs as, and let it read only those two secrets:

```bash
gcloud iam service-accounts create applynowai-run --project="$P" --display-name="ApplyNow AI on Cloud Run"
for s in applynowai-db-password applynowai-encryption-key; do
  gcloud secrets add-iam-policy-binding "$s" --project="$P" \
    --member="serviceAccount:applynowai-run@$P.iam.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done
```

Vertex AI calls use the `ApplyPilot Vertex` credential inside n8n, so this account needs no other role.

**Set a budget alert** in **Billing → Budgets & alerts**. It warns you by email. It doesn't stop spending: the daily message cap does that.

### 3. Deploy

```bash
./deploy/cloud/deploy-cloud-run.sh
```

It imports the workflows into Neon, deploys a new Cloud Run revision, and checks that the chat page answers and that nobody can claim the owner account. It ends with the chat URL.

To change the daily cap, run it with `APPLYPILOT_DAILY_MESSAGE_LIMIT=50 ./deploy/cloud/deploy-cloud-run.sh`.

The script doesn't update the database tables. If your Neon database is older than the newest file in `sql/migrations/`, run the migrations **before** you deploy. They are safe to run again:

```bash
set -a; . deploy/cloud/.env.cloud; set +a; for file in sql/migrations/*.sql; do docker run --rm -i -e PGPASSWORD="$DB_POSTGRESDB_PASSWORD" postgres:17 psql "host=$DB_POSTGRESDB_HOST dbname=$DB_POSTGRESDB_DATABASE user=$DB_POSTGRESDB_USER sslmode=require" -v ON_ERROR_STOP=1 < "$file"; done
```

After the first run of these migrations, run **00 Ingest Profile** in the admin n8n too.

### 4. Website (Cloudflare Pages)

The website in `site/` is plain HTML with n8n's chat widget. `site/config.js` holds the chat URL that the deploy prints.

1. Create a free Cloudflare account, then open **Workers & Pages → Create → Pages → Connect to Git**.
2. Choose this GitHub repository. Set **Project name** to `applynowai`, **Production branch** to `main`, **Framework preset** to `None`, leave **Build command** empty, and set **Build output directory** to `site`.
3. Save and deploy. The site is at `https://applynowai.pages.dev`, and Cloudflare publishes it again on every push to `main`.

To preview it locally: `python3 -m http.server 8787 --directory site`, then open http://localhost:8787. Opened there, the page talks to the n8n on your own computer, not to Cloud Run, so `Tailor my CV` makes a PDF as long as your local containers run.

## Day to day

- **Cold start:** the first message after a quiet period waits for n8n to start.
- **Logs:** **Cloud Run → applynowai-n8n → Logs**.
- **Failed runs:** start the admin n8n and open **Executions**. Successful runs aren't stored.
- **Change the demo profile or workflows:** edit them, then deploy again. After a profile change, run **00 Ingest Profile** in the admin n8n.

## Switch it off

- **Pause it, keep everything:** make the service private, so only you can call it:

  ```bash
  gcloud run services remove-iam-policy-binding applynowai-n8n --region=europe-west1 --member=allUsers --role=roles/run.invoker
  ```

  To reopen it, run the same command with `add-iam-policy-binding`.
- **Remove it:** `gcloud run services delete applynowai-n8n --region=europe-west1`, then delete the Neon project.
