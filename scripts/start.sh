#!/bin/sh
# Container entrypoint. SERVICE_ROLE selects the process; defaults to the web service.
set -e
cd /app/server

if [ "$SERVICE_ROLE" = "worker" ]; then
  echo "Starting Renwu worker"
  exec node --import tsx src/worker.ts
fi

echo "Applying database migrations"
npx prisma migrate deploy

# Seeds demo data only when the database is empty (set SEED_DEMO=false to disable).
node --import tsx prisma/seed.ts

echo "Starting Renwu web"
exec node --import tsx src/index.ts
