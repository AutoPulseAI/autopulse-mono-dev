#!/usr/bin/env bash
set -euo pipefail
DIR="${PHOTON_DIR:-/opt/photon}"
VERSION="${PHOTON_VERSION:-1.3.0}"
DATA_URL="https://download1.graphhopper.com/public/north-america/usa/photon-db-usa-1.0-latest.tar.bz2"
sudo apt-get update -y
sudo apt-get install -y openjdk-21-jre-headless pbzip2 curl
sudo mkdir -p "$DIR"
sudo chown "$(id -u):$(id -g)" "$DIR"
cd "$DIR"
curl -fL -o photon.jar "https://github.com/komoot/photon/releases/download/${VERSION}/photon-${VERSION}.jar"
rm -rf photon_data
curl -fL "$DATA_URL" | pbzip2 -cd | tar x
sudo cp "$(dirname "$(readlink -f "$0")")/photon.service" /etc/systemd/system/photon.service
sudo sed -i "s#/opt/photon#${DIR}#g; s#User=photon#User=$(id -un)#" /etc/systemd/system/photon.service
sudo systemctl daemon-reload
sudo systemctl enable --now photon
for i in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:2322/api/?q=1600+Pennsylvania+Ave&limit=1" >/dev/null; then echo "Photon is up on 127.0.0.1:2322"; exit 0; fi
  sleep 5
done
echo "Photon did not answer; see: journalctl -u photon -n 50" >&2
exit 1
