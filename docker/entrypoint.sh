#!/bin/sh
# First start: create data folders and install the generated campus flow for Node-RED.
set -e
mkdir -p /data/nodered
if [ -z "$MONGO_URI" ]; then
  echo "WARNING: MONGO_URI is not set — add your MongoDB Atlas connection string to backend/.env"
fi
if [ ! -f /data/nodered/flows.json ] || [ "${NODERED_RESET_FLOWS:-false}" = "true" ]; then
  cp /opt/energisync/flows.json /data/nodered/flows.json
  echo "Installed EnergiSync campus flow for Node-RED"
fi
exec /usr/bin/supervisord -c /etc/supervisor/supervisord.conf
