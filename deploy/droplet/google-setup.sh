#!/usr/bin/env bash
# Sets up Google Classroom sign-in for this server, as far as Google allows.
#
#   cd ~/duedatebuddy/deploy/droplet && bash google-setup.sh
#
# What it automates (through Google's gcloud tool, run in Docker, nothing installed):
#   1. Signs you in to Google Cloud (you paste a code from your browser).
#   2. Creates a Google Cloud project and turns on the Classroom API.
# What Google requires you to click yourself (it opens no API for these):
#   3. The consent screen (app name, scopes, test users).
#   4. The OAuth client. The script prints direct links and the exact values.
# Then it asks for the client ID and secret, saves them to .env and restarts
# the app.
#
# Options (environment variables): APP_NAME (default HWDueBy), PROJECT_ID.
set -euo pipefail

cd "$(dirname "$0")"
APP_NAME="${APP_NAME:-HWDueBy}"
IMAGE="gcr.io/google.com/cloudsdktool/google-cloud-cli:alpine"
bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
pause() { read -r -p "Press Enter when done... " _; }

[ -f .env ] || { echo "No .env here. Run: cp .env.example .env, fill it in, then run this again."; exit 1; }
command -v docker >/dev/null || { echo "Docker isn't installed. Follow steps 1-3 of the Droplet guide first."; exit 1; }

APP_URL="$(grep -E '^APP_URL=' .env | tail -1 | cut -d= -f2- | tr -d '"' | sed 's#/*$##')"
case "$APP_URL" in
  https://*) ;;
  *) echo "Set APP_URL in .env to your https address first (for example https://test.hwdueby.com)."; exit 1 ;;
esac
REDIRECT="$APP_URL/api/google/callback"
HOST="${APP_URL#https://}"
DOMAIN_ROOT="$(echo "$HOST" | awk -F. '{ if (NF>=2) print $(NF-1)"."$NF; else print $0 }')"

gcloud() {
  docker run --rm -i $([ -t 0 ] && echo -t) -v duedatebuddy_gcloud:/root/.config/gcloud "$IMAGE" gcloud "$@"
}

bold "Step 1 of 5: sign in to Google Cloud"
echo "Use YOUR OWN Google account (not your child's school account)."
echo "If this account has never opened console.cloud.google.com, open it once first and accept the terms."
docker pull -q "$IMAGE" >/dev/null
if ! gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | grep -q @; then
  gcloud auth login --no-launch-browser
fi
ACCOUNT="$(gcloud auth list --filter=status:ACTIVE --format='value(account)')"
echo "Signed in as $ACCOUNT"

bold "Step 2 of 5: create the project and turn on the Classroom API"
PROJECT_ID="${PROJECT_ID:-$(echo "$APP_NAME" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9')-$(( RANDOM % 900000 + 100000 ))}"
if gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
  echo "Project $PROJECT_ID already exists, using it."
else
  gcloud projects create "$PROJECT_ID" --name="$APP_NAME"
fi
gcloud services enable classroom.googleapis.com --project "$PROJECT_ID"
echo "Project $PROJECT_ID is ready with the Classroom API on."

C="https://console.cloud.google.com"
bold "Step 3 of 5: consent screen (about 3 minutes, in your browser)"
cat <<EOF
Open: $C/auth/overview?project=$PROJECT_ID  and click "Get started"
(signed in as $ACCOUNT)

  App name ............ $APP_NAME
  User support email .. $ACCOUNT
  Audience ............ External
  Contact email ....... $ACCOUNT
  Agree to the policy and click Create.

Then open: $C/auth/branding?project=$PROJECT_ID
  Authorized domains -> Add domain: $DOMAIN_ROOT -> Save

Then open: $C/auth/scopes?project=$PROJECT_ID
  Add or remove scopes -> paste both lines into "Manually add scopes" -> Add to table -> Update -> Save:
    https://www.googleapis.com/auth/classroom.courses.readonly
    https://www.googleapis.com/auth/classroom.coursework.me.readonly

Then open: $C/auth/audience?project=$PROJECT_ID
  Test users -> Add users -> your child's school email -> Save
  (Later, once it works: "Publish app" here, or the connection expires every 7 days.)
EOF
pause

bold "Step 4 of 5: create the OAuth client"
cat <<EOF
Open: $C/auth/clients/create?project=$PROJECT_ID

  Application type ......... Web application
  Name ..................... $APP_NAME web
  Authorized redirect URIs . + Add URI: $REDIRECT
  Click Create. Keep the window with the Client ID and Client secret open.
EOF
pause

bold "Step 5 of 5: save the values"
while :; do
  read -r -p "Client ID: " CLIENT_ID
  [[ "$CLIENT_ID" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] && break
  echo "That doesn't look like a client ID (it ends in .apps.googleusercontent.com). Try again."
done
while :; do
  read -r -s -p "Client secret (hidden as you type): " CLIENT_SECRET; echo
  [[ "$CLIENT_SECRET" =~ ^[A-Za-z0-9_-]{20,}$ ]] && break
  echo "That doesn't look like a client secret (it usually starts with GOCSPX-). Try again."
done

cp .env ".env.backup.$(date +%Y%m%d%H%M%S)"
set_env() {
  if grep -qE "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
set_env GOOGLE_CLIENT_ID "$CLIENT_ID"
set_env GOOGLE_CLIENT_SECRET "$CLIENT_SECRET"
chmod 600 .env
echo "Saved to .env (a backup of the old file is next to it)."

docker compose up -d
bold "Done."
cat <<EOF
Log in to $APP_URL, open your student's section and click "Connect Google Classroom".
Sign in with the school account you added as a test user.

If it says "access blocked" or "admin_policy_enforced", the school blocks outside apps:
see docs/ADDING-HOMEWORK.md. Other errors: docs/GOOGLE-CLASSROOM-SETUP.md (Troubleshooting).
EOF
