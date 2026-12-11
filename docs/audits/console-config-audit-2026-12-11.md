# Console Configuration Audit — 2026-12-11

Read-only audit of the Google Cloud / Firebase / DNS configuration for `guianegocios-prod`
and `guianegocios.net`. Everything below was measured with `dig`, `gcloud`, the Firebase CLI
token, the Firestore Admin SDK, or `curl`. Items marked **ACTION** are not yet done.

## 1. Data safety — COMPLETE

| Setting | State |
| :--- | :--- |
| Point-in-time recovery | `POINT_IN_TIME_RECOVERY_ENABLED`, 604800s (7 days) |
| Delete protection | `DELETE_PROTECTION_ENABLED` |
| Automated backups | 7 retained, newest 2026-12-10T05:46Z, daily, 7d retention |
| Location | `nam5` (multi-region US) |
| Firestore rules | deployed ruleset byte-identical to `firestore.rules` |

## 2. Email / DNS

| Record | Value | State |
| :--- | :--- | :--- |
| NS | `dns1/dns2.registrar-servers.com` (Namecheap BasicDNS) | ok |
| MX | `1 smtp.google.com` | ok |
| SPF | `v=spf1 include:_spf.google.com ~all` | ok |
| DKIM | `google._domainkey` 2048-bit RSA | ok |
| **DMARC** | **missing** | **ACTION** |
| CAA | missing | optional (see §6) |
| TLS | Google Trust Services `WR3`, valid to 2027-01-28 | ok |

Outbound mail from the site goes through `smtps://smtp.gmail.com` as `info@guianegocios.net`
(read from the `ext-firestore-send-email-processqueue` Cloud Run env). Both senders
(Workspace webmail and Gmail SMTP) are Google-authenticated, so SPF and DKIM both align.

### DMARC record to add — Namecheap → Advanced DNS → Add New Record

```
Type:  TXT Record
Host:  _dmarc
Value: v=DMARC1; p=quarantine; rua=mailto:info@guianegocios.net; fo=1
TTL:   Automatic
```

`p=quarantine` is safe here because no third-party sender exists. Use `p=none` instead if a
newsletter or CRM is later found sending as this domain.

Verify:

```bash
dig +short TXT _dmarc.guianegocios.net
```

Then send a message from `info@guianegocios.net` to a Gmail address and confirm the received
headers contain `spf=pass` and `dkim=pass` plus a `dmarc=pass` line.

## 3. API keys — 3 exist

| Key | Restrictions | Assessment |
| :--- | :--- | :--- |
| Browser key `72aeff50-…` | 27 Firebase API targets, **no referrer** | public by design (ships in `dist/`); referrer restriction would stop quota theft |
| Gemini key `0b874ec2-…` | `generativelanguage.googleapis.com` only | **unused, unexposed** |
| Gemini key `fcbd9ff7-…` | `generativelanguage.googleapis.com` only | **unused, unexposed** |

Both Gemini keys were checked against `src/`, `public/`, `scripts/`, `dist/` and the full git
history: **0 occurrences**. The application calls Vertex AI (`aiplatform.googleapis.com`), never
the Developer API.

**ACTION (optional):** delete both Gemini keys, or leave them — they cannot be reached unless the
string leaks, and it does not exist anywhere in the repo.

**ACTION (optional):** add an HTTP referrer restriction to the browser key. Allowed origins would
need `guianegocios.net`, `www.guianegocios.net`, the two `web.app`/`firebaseapp.com` hosts, and
`localhost` for development.

## 4. Auth

| Setting | State |
| :--- | :--- |
| Providers | email (password required) + `google.com` |
| Authorized domains | `localhost`, `guianegocios-prod.firebaseapp.com`, `guianegocios-prod.web.app`, `guianegocios.net`, `guianegocios-prod--mora-fag48riy.web.app` |
| MFA | disabled |

The preview-channel domain returns 404 and can be pruned from the authorized-domain list.
`www.guianegocios.net` is absent, which is fine — it 301s to the apex.

## 5. Hosting, App Check, Functions

| Setting | State |
| :--- | :--- |
| Hosting sites | 1 (default), no strays |
| Custom domains | apex ACTIVE; `www` `MOVED_PERMANENTLY` → apex |
| App Check enforcement | `firestore`, `identitytoolkit`, `places`, `firebaseml` enforced |
| Callables | 11/11 enforce App Check in code (probe → 401) |
| Deployed functions | 25, all `nodejs24`, updated 2026-12-10T13:55Z |
| Scheduler jobs | 13, all ENABLED, all last attempts `ok` |
| Extension | `firestore-send-email` 0.2.10 ACTIVE |

## 6. Open items

1. **DMARC** — record above (§2).
2. **CAA (optional)** — Firebase certificates are issued by Google Trust Services, so the record
   would be `0 issue "pki.goog"`. Do not add a CAA record without this value: a wrong CAA blocks
   certificate renewal and takes the site down over HTTPS.
3. **Extension SMTP credential is a plaintext Cloud Run env var.** Extension 0.2.10 predates
   secret parameters and Secret Manager shows no secrets. Anyone with Cloud Run viewer on the
   project can read the Gmail app password. Fixing it means rotating the app password and
   reconfiguring the extension.
4. **No billing budget alert verified** — the Cloud Billing Budget API is disabled on the quota
   project, so it could not be read. Check Billing → Budgets & alerts in the console.
5. **Privacy / Terms pages** still return 404 in every locale.
6. **Brave Search API key** is absent from `settings/admin`, so `backlink-prospects` stays empty.
7. **Pexels key** is live and present in public git history; Pexels exposes no rotation API.
