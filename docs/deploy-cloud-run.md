# Public demo on Google Cloud Run

The public demo runs n8n on Google Cloud Run and keeps its data in a free Neon Postgres database. Cloud Run starts n8n when someone chats and stops it when nobody does, so a quiet month costs nothing to host.

```text
website (Cloudflare) ──chat──▶ n8n on Cloud Run ──▶ Neon Postgres
                                          │
                                          ├──▶ cv-renderer (same instance, not public): CV data to PDF
                                          └──▶ Gemini on Vertex AI, Tavily
admin n8n on your laptop (port 5679) ──▶ the same Neon database
```

- **Only the chat is public.** The n8n editor is turned off on Cloud Run (`N8N_DISABLE_UI=true`). You manage workflows, credentials and the profile from an admin n8n on your laptop, connected to the same database.
- **Demo rules:** visitors use the fictional John Doe profile, `approve` stores nothing, and a daily cap counts every message from every visitor (`APPLYPILOT_DAILY_MESSAGE_LIMIT`, default `30`, per UTC day).
- **The PDF service is private.** `cv-renderer` runs as a second container inside the n8n service. Only n8n's port gets traffic from the internet. n8n reaches the PDF service at `http://localhost:8080`, which exists only inside that instance.
- **Tailored CVs:** the download link holds a random ID, uses the public n8n address and works for 24 hours. The file is deleted when the next CV is made after that.
- **No Google Sheet:** the public demo doesn't log applications.

## What it costs

| Piece | Cost |
| --- | --- |
| Cloud Run | Free within the monthly free amount (Tier 1 regions: 240,000 vCPU-seconds and 450,000 GiB-seconds with CPU always on). n8n keeps running for up to 15 minutes after the last message, and that time counts too. The two containers together use 2 vCPUs and 2.5 GiB, so the free amount covers about 33 hours of running time a month. After that, an hour costs about $0.15. |
| Artifact Registry | Stores the PDF service's image. Free up to 0.5 GB per billing account, then about $0.10 per GB a month. The cleanup rule below keeps two versions. |
| Neon | Free plan: 1 GB of storage. Only failed executions are kept, for 3 days. |
| Secret Manager | Free for two secrets at this usage |
| Gemini | Paid for every message. The daily cap limits the worst case to cap × cost per message × 30 a month. A tailored CV takes several model calls, so it can cost more than other messages. |

Check current prices on the [Cloud Run pricing](https://cloud.google.com/run/pricing), [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing) and [Neon plans](https://neon.com/docs/introduction/plans) pages.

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
7. Start the admin n8n again, run **00 Ingest Profile** (it also stores the CV that "Tailor my CV" uses), then stop it: `docker compose -f deploy/cloud/admin.compose.yml down`

### 2. Google Cloud

Run these in the project folder, signed in with `gcloud auth login`. Every command names the project from `deploy/cloud/.env.cloud`, because `gcloud`'s default project may be a different one.

```bash
set -a; . deploy/cloud/.env.cloud; set +a; P="$APPLYPILOT_GCP_PROJECT"
```

```bash
gcloud services enable --project="$P" run.googleapis.com secretmanager.googleapis.com iam.googleapis.com cloudresourcemanager.googleapis.com artifactregistry.googleapis.com
```

Create the store for the PDF service's image, and let Docker push to it:

```bash
gcloud artifacts repositories create applynowai --project="$P" --location=europe-west1 --repository-format=docker
```

```bash
gcloud auth configure-docker europe-west1-docker.pkg.dev
```

Keep only the two newest images, so storage stays free. The older one is there for a rollback:

```bash
echo '[{"name":"keep-2","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":2}},{"name":"delete-rest","action":{"type":"Delete"},"condition":{"tagState":"any"}}]' > /tmp/applynowai-cleanup.json && gcloud artifacts repositories set-cleanup-policies applynowai --project="$P" --location=europe-west1 --policy=/tmp/applynowai-cleanup.json --no-dry-run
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

It needs Docker running. In this order, it:

1. builds the PDF service for `linux/amd64` and pushes it to Artifact Registry,
2. runs every file in `sql/migrations/` on Neon (they only add what is missing, so running them again is safe),
3. imports and publishes every workflow in `workflows/`,
4. deploys a new Cloud Run revision with both containers,
5. checks that the chat page answers, that nobody can claim the owner account and that CV download links work.

It ends with the chat URL, and says so if the stored CV is missing.

To change the daily cap, run it with `APPLYPILOT_DAILY_MESSAGE_LIMIT=50 ./deploy/cloud/deploy-cloud-run.sh`.

### Add "Tailor my CV" to a demo that is already online

1. Create the image store with the three Artifact Registry commands from step 2.
2. Run `./deploy/cloud/deploy-cloud-run.sh`. It ends with a reminder to run the ingest.
3. Start the admin n8n with `docker compose -f deploy/cloud/admin.compose.yml up -d --build`, open http://localhost:5679, and run **00 Ingest Profile** once. **Do this right after the deploy:** until then, the new version has no stored profile, so every requirement shows as a gap. No new deploy is needed. Stop it with `docker compose -f deploy/cloud/admin.compose.yml down`.
4. Test the public chat: paste a posting, answer the questions, send `Tailor my CV`, and open the PDF link. The link must start with the public n8n address. The deploy script can't check this step, because it can't reach the PDF service.
5. Only then publish a website that shows the feature.

**If something is wrong:** send all traffic back to the previous revision. The new tables can stay, because the old version ignores them. The imported workflows stay too, so the old revision answers "Tailor my CV" with an error, but postings and letters work.

```bash
gcloud run revisions list --project="$P" --region=europe-west1 --service=applynowai-n8n
```

```bash
gcloud run services update-traffic applynowai-n8n --project="$P" --region=europe-west1 --to-revisions=REVISION_NAME=100
```

The next deploy sends all traffic to the new revision again.

### 4. Website (Cloudflare)

The website in `site/` is plain HTML with n8n's chat widget. `site/config.js` holds the chat URL that the deploy prints.

The live site is https://applynowai.myabdelhamid.workers.dev. It is a Cloudflare Worker that only serves the files in `site/`, connected to this repository's `main` branch. The first part of the address is the project's name. The second belongs to the whole Cloudflare account: change it under **Workers & Pages → Account details → Subdomain** (the pencil icon). The old address then stops working.

To set the site up from scratch, Cloudflare Pages needs the fewest settings:

1. Create a free Cloudflare account, then open **Workers & Pages → Create application**. Pages is the link at the bottom of that screen (**Get started** or **Continue to Pages**). Then choose **Import an existing Git repository**.
2. Choose this GitHub repository. Set **Project name** to `applynowai`, **Production branch** to `main`, **Framework preset** to `None`, leave **Build command** empty, and set **Build output directory** to `site`.
3. Save and deploy. Cloudflare shows the address, which ends in `.pages.dev`, and publishes the site again on every push to `main`.

To preview it locally: `python3 -m http.server 8787 --directory site`, then open http://localhost:8787. Opened there, the page talks to the n8n on your own computer, not to Cloud Run, so `Tailor my CV` makes a PDF as long as your local containers run.

## Day to day

- **Cold start:** the first message after a quiet period waits for n8n to start.
- **Logs:** **Cloud Run → applynowai-n8n → Logs**. The PDF service's lines are there too.
- **Failed runs:** start the admin n8n and open **Executions**. Successful runs aren't stored.
- **Change the demo profile or workflows:** edit them, then deploy again. After a profile change, run **00 Ingest Profile** in the admin n8n. The admin n8n has its own PDF service, so you can try "Tailor my CV" there too.

## Switch it off

- **Pause it, keep everything:** make the service private, so only you can call it:

  ```bash
  gcloud run services remove-iam-policy-binding applynowai-n8n --region=europe-west1 --member=allUsers --role=roles/run.invoker
  ```

  To reopen it, run the same command with `add-iam-policy-binding`.
- **Remove it:** `gcloud run services delete applynowai-n8n --region=europe-west1`, delete the image store with `gcloud artifacts repositories delete applynowai --location=europe-west1`, then delete the Neon project.
