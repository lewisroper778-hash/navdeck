# Journey logs on your TrueNAS

Every NAVDECK EFB (yours and your friends') sends each signed journey log and each closed safety report to your
TrueNAS, over the internet, with no static IP and nothing opened on your router:

    NAVDECK EFB  ──HTTPS──▶  upload.navdeck.online (Cloudflare)  ──tunnel──▶  NAVDECK receiver on TrueNAS
                                                                              /mnt/POOL/navdeck/
                                                                                Journey logs/<pilot>/<year>/…pdf
                                                                                Safety reports/<year>/…pdf

The receiver (`receiver.js`) only adds PDFs that come with the secret key. Nothing can be read, listed, changed or
deleted through it.

## 1. Put navdeck.online on Cloudflare (free)

1. Sign up at dash.cloudflare.com, **Add a domain**, enter `navdeck.online`, choose the **Free** plan.
2. Cloudflare shows two nameservers. In Spaceship: **Domains > navdeck.online > Nameservers > Custom**, paste them, save.
3. Wait until Cloudflare says the domain is **Active** (minutes to a few hours).

## 2. Create the tunnel

1. In the Cloudflare dashboard: **Networking > Tunnels > Create Tunnel**, name it `navdeck`.
2. Copy the **token** (the long text after `--token` in the install command). Skip installing it: TrueNAS runs it.
3. In the tunnel, on **Routes**: **Add route > Published application**. Hostname: subdomain `upload`, domain
   `navdeck.online`. Service URL: `http://receiver:8787`. Save. (Cloudflare adds the DNS record for you.)

## 3. Set it up on TrueNAS

1. **Datasets**: add a dataset `navdeck` (preset: SMB if you want to open the PDFs from your PC). In its
   permissions, give the user **apps** (568) **Modify**.
2. Copy `receiver.js` into it (over the SMB share), so it is at `/mnt/POOL/navdeck/receiver.js`. The PDFs are saved next to it.
3. **Apps > Discover Apps > ⋮ > Install via YAML**, name it `navdeck-receiver`, paste `navdeck-receiver.yaml` and
   replace POOL, the key and the token. Save.
4. Open https://upload.navdeck.online/health in a browser: it should say `{"ok":true,"app":"NAVDECK receiver"}`.

The key: any long random text, at least 24 characters. Keep it secret: it goes in the YAML and in GitHub only.

## 4. Tell NAVDECK

In GitHub: **lewisroper778-hash/navdeck > Settings > Secrets and variables > Actions > New repository secret**:

- `EFB_TRUENAS_URL` = `https://upload.navdeck.online`
- `EFB_TRUENAS_KEY` = the same key as in the YAML

The next NAVDECK release sends journey logs and safety reports to TrueNAS instead of Google Drive. The build checks
that the receiver answers. Once it works you can delete the `EFB_GDRIVE_URL` secret; the AI debrief does not need it.
