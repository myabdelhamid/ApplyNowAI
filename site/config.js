// The public chat endpoint of n8n on Cloud Run (deploy/cloud/deploy-cloud-run.sh prints it). Not a secret.
window.APPLYNOW_CHAT_URL = 'https://applynowai-n8n-753207098858.europe-west1.run.app/webhook/applypilot-chat/chat';
// Opened on your own computer, the page uses the local n8n instead.
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.APPLYNOW_CHAT_URL = 'http://localhost:5678/webhook/applypilot-chat/chat';
