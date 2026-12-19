// Prints the n8n credentials for CI as JSON, built from environment variables.
// n8n import:credentials encrypts plain values with N8N_ENCRYPTION_KEY.
// CI writes the output to a temporary file outside the repo and deletes it after the import.
// Google Sheets is left out on purpose: its OAuth sign-in needs a person.
const required = ['GCP_SA_KEY', 'TAVILY_API_KEY', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const key = JSON.parse(process.env.GCP_SA_KEY);
if (!key.client_email || !key.private_key) {
  console.error('GCP_SA_KEY is not a service account JSON key (no client_email or private_key).');
  process.exit(1);
}

const credentials = [
  {
    id: 'ciPostgres000001',
    name: 'ApplyPilot Postgres',
    type: 'postgres',
    data: {
      host: 'postgres',
      port: 5432,
      database: process.env.POSTGRES_DB,
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      ssl: 'disable',
    },
  },
  {
    id: 'ciVertex00000001',
    name: 'ApplyPilot Vertex',
    type: 'googleApi',
    data: { region: 'global', email: key.client_email, privateKey: key.private_key },
  },
  {
    id: 'ciTavily00000001',
    name: 'ApplyPilot Tavily',
    type: 'httpHeaderAuth',
    data: { name: 'Authorization', value: `Bearer ${process.env.TAVILY_API_KEY}` },
  },
];

process.stdout.write(JSON.stringify(credentials));
