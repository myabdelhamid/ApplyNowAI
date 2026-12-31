# Run a private copy on AWS EC2

This is optional. The public demo runs on [Google Cloud Run](deploy-cloud-run.md) and doesn't need this server. This guide runs ApplyNow AI on one small AWS server. n8n is never exposed to the internet: you open it through an SSH tunnel from your laptop.

**Cost:** a `t3.small` with a 20 GiB disk and a public IP costs roughly $20 to 25 a month if it runs nonstop. When the server is stopped, you pay only for the disk. Prices vary by region.

**Time:** about 2 hours the first time.

## 1. Secure the AWS account (20 min)

1. Turn on MFA for the root account: account menu → **Security credentials** → **Assign MFA device**.
2. Create an IAM user for daily work (**IAM → Users → Create user**), give it console access and turn on MFA for it too. Sign in as this user from now on, not as root.
3. Create a budget alarm: **Billing and Cost Management → Budgets → Create budget → Monthly cost budget**.

## 2. Launch the server (15 min)

In **EC2 → Launch instance**:

| Setting | Value |
| --- | --- |
| System | Ubuntu Server 24.04 LTS, 64-bit (x86) |
| Instance type | `t3.small` (n8n, Postgres and the PDF service share its 2 GB of memory) |
| Key pair | New, ED25519, `.pem`. You can download it only once. |
| Security group | SSH from **My IP** only. No HTTP or HTTPS. |
| Disk | 20 GiB, gp3 |

On your laptop, move the key somewhere safe and make it private. SSH refuses a key that other users can read:

```bash
mkdir -p ~/.ssh && mv ~/Downloads/applypilot-key.pem ~/.ssh/
chmod 400 ~/.ssh/applypilot-key.pem
```

## 3. Prepare the server (15 min)

Connect with the server's **Public IPv4 address** from the EC2 console:

```bash
ssh -i ~/.ssh/applypilot-key.pem ubuntu@SERVER_IP
```

On the server, install updates and Docker, then add 2 GB of swap (disk space used as spare memory):

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io docker-compose-v2 docker-buildx
sudo usermod -aG docker ubuntu
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab   # run this line only once
sudo reboot
```

Reconnect after a minute, then check:

```bash
docker run --rm hello-world && docker compose version && free -h
```

You should see "Hello from Docker!", a Compose version, and 2.0Gi of swap.

## 4. Copy the code and settings (20 min)

On the server:

```bash
git clone https://github.com/myabdelhamid/ApplyNowAI.git ApplyPilot && cd ApplyPilot
openssl rand -hex 32                      # copy this for N8N_ENCRYPTION_KEY
cp .env.example .env && chmod 600 .env && nano .env
```

In `.env`, set a new `POSTGRES_PASSWORD`, the new `N8N_ENCRYPTION_KEY`, your `APPLYPILOT_GCP_PROJECT` and your `APPLYPILOT_SHEET_ID`. Leave the rest as it is.

Git ignores `data/profile/`, so copy it from your laptop:

```bash
scp -i ~/.ssh/applypilot-key.pem -r data/profile ubuntu@SERVER_IP:~/ApplyPilot/data/
```

Check it on the server. You should see `0`, `valid` and your profile's `.md` files:

```bash
grep -c change-me .env; docker compose config -q && echo valid; find data/profile -name '*.md'
```

## 5. Start it and open n8n (45 min)

On the server:

```bash
docker compose up -d && docker compose ps
```

Postgres should be `healthy`, and n8n and the PDF service `Up`. n8n listens only on the server's `127.0.0.1`, so open a tunnel from your laptop. If ApplyNow AI also runs on your laptop, stop it first (`docker compose stop`), because both use port 5678.

```bash
ssh -i ~/.ssh/applypilot-key.pem -N -L 5678:127.0.0.1:5678 ubuntu@SERVER_IP
```

The tunnel prints nothing, so leave that tab open. Then:

1. Open http://localhost:5678 and create the owner account.
2. Create the four credentials from [README step 3](../README.md#3-credentials-in-n8n-15-min) and [step 4](../README.md#4-google-sheet-and-its-credential-20-min). The Postgres host is `postgres`, and its database, user and password come from the **server's** `.env`. The Google OAuth redirect URI stays `http://localhost:5678/...`, because the tunnel uses that address.
3. Import the workflows on the server. Create the credentials first, because the import matches them by name.

   ```bash
   ./scripts/import-workflows.sh
   ```

4. In n8n, run **00 Ingest Profile**.

## 6. Check it (15 min)

1. Paste a posting into the chat. You should get the fit score and questions. Reply `none`, then `Write a cover letter`. You should get a letter and a new row in your Sheet.
2. Reboot the server (`sudo reboot`), wait 2 minutes and reconnect. `docker compose ps` should show all three containers running again. `restart: unless-stopped` in `docker-compose.yml` starts them again after a reboot.

## Day to day

**Update it**, on the server:

```bash
cd ~/ApplyPilot && git pull && SSH_ORIGINAL_COMMAND=$(git rev-parse HEAD) ./scripts/deploy.sh
```

[scripts/deploy.sh](../scripts/deploy.sh) builds the PDF service first, so if that fails, the running app hasn't changed. Then it updates the database, imports the workflows, restarts n8n and waits until the chat page answers. It loads the profile only if none is stored yet: after a change in `data/profile/`, run **00 Ingest Profile** by hand. If `docker buildx version` fails, run `sudo apt install -y docker-buildx` first.

**Save money:** stop the instance in the EC2 console when you're not using it, and start it again when you need it. The containers start by themselves.

**Two addresses can change:**

- **The server's public IP** usually changes after you stop and start the instance, but not after a reboot. Copy the new one from the EC2 console. An Elastic IP keeps it fixed, but AWS charges for it.
- **Your own IP** can change too. SSH then fails with `Operation timed out`. In the security group, set the SSH rule to **My IP** again.

**If SSH fails:**

| You see | Fix |
| --- | --- |
| `Operation timed out` | Your IP or the server's IP changed. See above. |
| `Permission denied (publickey)` | Check the username `ubuntu` and the key path. |
| `UNPROTECTED PRIVATE KEY FILE` | `chmod 400 ~/.ssh/applypilot-key.pem` |
| `Address already in use` (tunnel) | Something on your laptop is using port 5678. Stop your local ApplyNow AI. |

**Never** open port 5678 in the security group or commit `.env`. The tunnel is what keeps n8n private.

## Turn off the old automatic deploy

Until December 2026, GitHub Actions deployed every tested push to this server. If you set that up and keep the server, close what it needed:

1. In the security group, change the SSH source from **Anywhere-IPv4** back to **My IP**.
2. On the server, remove the deploy key: `sed -i '/github-deploy$/d' ~/.ssh/authorized_keys`
3. In the GitHub repo, delete the secrets `EC2_HOST`, `EC2_KNOWN_HOSTS` and `EC2_SSH_KEY`. Keep `GCP_SA_KEY` and `TAVILY_API_KEY`: the tests use them.
