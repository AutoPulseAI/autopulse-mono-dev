# Photon (US address suggestions)

The CRM's address boxes call `/api/address`, which asks Photon. Without `PHOTON_URL` the boxes are plain text.

1. On the box that will run it (Ubuntu, 8 GB RAM, ~50 GB free disk): `bash scripts/photon/setup.sh`
   (downloads Photon 1.3.0 and the US data, ~14 GB, and starts the `photon` service on 127.0.0.1:2322).
2. In the CRM's server `.env`: `PHOTON_URL=http://127.0.0.1:2322` (same box) or the box's private address, then restart the CRM.
3. Check: `curl "http://127.0.0.1:2322/api/?q=1600+Pennsylvania+Ave&limit=1"`

Refresh the data: run `setup.sh` again.
