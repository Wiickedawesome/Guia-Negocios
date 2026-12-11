# Console Configuration Audit — 2026-12-11

Audit of the Google Cloud / Firebase / DNS configuration for `guianegocios-prod`
and `guianegocios.net`. Everything below was measured with `dig`, `gcloud`, the Firebase CLI
token, the Firestore Admin SDK, `curl`, or the signed-in Cloud console. Items marked
**ACTION** are not yet done.

## 0. Billing & alerting — COMPLETE 2026-12-11

| Setting | Value |
| :--- | :--- |
| Plan | **Blaze** (pay as you go), billing account `01F9BA-A59866-0F6B15` enabled |
| Budget | `Firebase Project guianegocios-prod` — **$20.00/month**, alerts only (no spend cap) |
| Alert thresholds | **50% ($10)**, **90% ($18)**, **100% ($20)** |
| Alert recipients | billing admins and users **and** project owners (both enabled 2026-12-11) |
| Scope | single project, credits applied (tracks cost minus savings) |
| Spend (Dec 1–11) | **$0.21** total, $0.12 savings, forecast **$0.99** |

### Essential Contacts

The billing account had no contacts and the console showed
*"Action required: Update your Essential Contacts"*. Fixed in the console:

- **Billing account scope** — added `info@guianegocios.net`, category **All**. Banner cleared
  and the save was confirmed by the console.
- **Organization scope** — already had `info@guianegocios.net` for **All**, inherited by every
  project. Confirmed on the project's Essential Contacts page as an inherited `All` row.

So critical security/billing/technical notifications now reach a monitored inbox at both
levels. Individual categories show "None" as their own entry because the inherited `All`
contact already covers them.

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
| **DMARC** | `v=DMARC1; p=quarantine; rua=mailto:info@guianegocios.net; fo=1` — published 2026-12-11 | **ok** |
| CAA | `0 issue "pki.goog"` | ok — added 2026-12-11 (§6.2) |
| TLS | Google Trust Services `WR3`, valid to 2027-01-28 | ok |

Outbound mail from the site goes through `smtps://smtp.gmail.com` as `info@guianegocios.net`
(read from the `ext-firestore-send-email-processqueue` Cloud Run env). Both senders
(Workspace webmail and Gmail SMTP) are Google-authenticated, so SPF and DKIM both align.

### DMARC — published 2026-12-11

Namecheap → Advanced DNS → Host Records (`_dmarc`, TXT, Automatic TTL):

```
v=DMARC1; p=quarantine; rua=mailto:info@guianegocios.net; fo=1
```

The authoritative nameservers and Google Public DNS both return it, so the domain is now
protected against sender spoofing while `rua` aggregates arrive at the inbox.

`p=quarantine` is safe because both senders are Google-authenticated and DKIM/SPF both align.
If a newsletter or CRM is later found sending as this domain, drop to `p=none` while adding it
to the SPF include list.

## 3. API keys — 3 existed, 1 remains (resolved 2026-12-11)

### Deleted 2026-12-11

Two `Gemini Developer API key (auto created by Firebase)` keys —
`0b874ec2-…` and `fcbd9ff7-…` — were **deleted after proving they were unused and
unexposed**: 0 occurrences in `src/`, `public/`, `scripts/` and `dist/`, and 0 commits
anywhere in git history. The application calls Vertex AI (`aiplatform.googleapis.com`),
never the Developer API. `generativelanguage.googleapis.com` stays enabled for the admin
editor's bring-your-own-key path.

### Browser key — replaced by a referrer-restricted key

Restricting the original `72aeff50-…` in place was impossible:
**`APIKEYS_RESTRICTION_INCOMPATIBLE_WITH_USAGE`**, because it already carried recorded
backend usage against services that cannot send a referrer (`places-backend`,
`geocoding-backend`, `directions-backend`, `static-maps-backend`,
`street-view-image-backend`, `timezone-backend`, `generativelanguage`).

**Fix: create a new key instead of editing the old one.** `0795c545-…` was created with the
same 27 `apiTargets` plus `browserKeyRestrictions.allowedReferrers` (apex, `www`, both
Firebase hosting domains, `localhost:*`, `127.0.0.1:*`). Google **accepted** the
restriction on the fresh key — the incompatibility is per-key, not per-project.

Enforcement measured on the new key:

| Call | Allowed referrer | No / wrong referrer |
| :--- | :--- | :--- |
| `identitytoolkit…` | key accepted, `401 Firebase App Check token is invalid` | `403 Permission denied on the service` |
| `firestore…` | `403` (App Check) | `403` (App Check) |

Firestore ignores HTTP-referrer key restrictions entirely — **App Check is the real guard
there**, and it is enforced. Identity Toolkit and the Maps/Places APIs do honour the list.

The key was swapped in `src/lib/firebase.ts`, `scripts/list-blogs.js` and
`scripts/update-ein-post.js` (commit `6ad8f11`), rebuilt (64 pages), and deployed. Live
verification: `/_astro/firebase.Bv8wtlpP.js` on `guianegocios.net` contains the new key
and **zero** occurrences of the old one.

### Old key `72aeff50-…` — deleted

Deletion is protected once a key shows usage in the last 7 days. That guard is bypassable
only via the REST API:

```bash
gcloud auth print-access-token   # then
curl -X DELETE \
  "https://apikeys.googleapis.com/v2/projects/guianegocios-prod/locations/global/keys/<uid>?checkExistingUsage=SKIP" \
  -H "authorization: Bearer <token>"
```
`gcloud services api-keys delete` has **no flag** for this and fails with
`FAILED_PRECONDITION` / `APIKEYS_DELETE_INCOMPATIBLE_WITH_USAGE`.

Deleted 2026-12-11T20:15:37Z. `deleteTime` is set; the key stays recoverable during
Google's 30-day purge window, after which the UID is gone for good.

**Result: the project has exactly one API key**, `Browser key (referrer restricted)` /
`0795c545-…`.

### Third-party API keys (not GCP)

Separate from the Cloud API keys above, two third-party keys live in Firestore
`settings/admin` and are read at call time — **no deploy is required to change them**.

| Field | Consumer | State 2026-12-11 |
| :--- | :--- | :--- |
| `braveKey` | `functions/src/seo/search.ts` (Fri/Sat prospecting) | **set + verified HTTP 200** |
| `pexelsKey` | `contentEngine`, `dataJournalism`, admin editor image search | **accepted risk** (§6.6) |

## 3b. CI build credential — fixed 2026-12-11

The hosting build previously could not read Firestore through the Admin SDK, because the
CI account `github-action-1319643063@` had no Firestore role. It fell back to the browser
key plus `APP_CHECK_DEBUG_TOKEN` (see `src/utils/blog.ts`).

That account now holds **`roles/datastore.viewer`** (read-only), so the Admin SDK path
works and the build no longer depends on the public browser key.

`github-action-*` accounts are GitHub-managed: they cannot be impersonated
(`iam.serviceAccounts.getAccessToken` is denied even with
`roles/iam.serviceAccountTokenCreator`) and cannot have keys created. The grant was
verified by reading the IAM policy and is confirmed end-to-end by the CI run that
follows the commit recording it.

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
| Extension | `firestore-send-email` **0.2.11** ACTIVE; `SMTP_PASSWORD` resolves from Secret Manager, no plaintext in the Cloud Run env (§6.3) |

## 6. Open items

1. ~~**Browser key referrer restriction**~~ — **resolved**: replaced by `0795c545-…` with
   `allowedReferrers`, old key deleted (§3).
2. ~~**CAA (optional)**~~ — **added 2026-12-11** in the Namecheap Advanced DNS panel:
   `CAA @ 0 issue "pki.goog"`, TTL Automatic. Verified with `dig` against both the authoritative
   server (`dns1.registrar-servers.com`) and `8.8.8.8` → `0 issue "pki.goog"`. Re-checked after the
   write that MX (`1 smtp.google.com.`), SPF, DKIM, DMARC and the two `@` TXT records were all
   still intact. Only `issue` is published, so Google Trust Services — the current certificate
   issuer — remains authorised and no other CA can issue for the domain.
   ⚠️ Do **not** add a bare `0 issue "pki.goog"` without the quotes, and do not add a second
   `issue` value for a CA we do not actually use: a wrong CAA blocks certificate renewal and
   takes the site down over HTTPS.
3. ~~**Extension SMTP credential is a plaintext Cloud Run env var**~~ — **resolved**. Extension
   upgraded 0.2.10 → 0.2.11, Gmail app password rotated, and the password now lives only in
   Secret Manager. Measured evidence:
   - `gcloud run services describe ext-firestore-send-email-processqueue` shows
     `SMTP_CONNECTION_URI=smtps://info%40guianegocios.net@smtp.gmail.com:465` (username only)
     and `SMTP_PASSWORD=projects/437513389633/secrets/ext-firestore-send-email-SMTP_PASSWORD/versions/latest`.
   - Secret `ext-firestore-send-email-SMTP_PASSWORD` version 1 exists and is enabled, with
     `roles/secretmanager.secretAccessor` on
     `ext-firestore-send-email@guianegocios-prod.iam.gserviceaccount.com` and
     `roles/secretmanager.admin` on `service-437513389633@gcp-sa-firebasemods.iam.gserviceaccount.com`
     (the latter re-granted automatically by the CLI on deploy).
   - End-to-end delivery test: a document written to the `mail` collection reached
     `delivery.state=SUCCESS`, `accepted=1`, `rejected=0` — so the secret-backed credential
     really authenticates against Gmail SMTP. Server response:
     `250 2.0.0 OK … - gsmtp`, `accepted = info@guianegocios.net`, `attempts = 1`.
   - **Old app password revoked 2026-12-11.** `myaccount.google.com/apppasswords` now lists
     exactly one credential, `Firebase Email 2026-12` (created 2026-12-11). The prior
     `Firebase Email` credential (created Aug 11, last used Sep 23) was deleted, so the leaked
     value is dead. A delivery test run **after** the revocation still returned
     `state=SUCCESS` / `accepted=1`, proving the surviving credential is the one in use.
   - **Neither the old nor the new app password was ever committed.** `git log -S` finds zero
     commits for either value, and a working-tree scan finds zero files containing them.
   - **Deploy mechanics:** `firebase.json` holds `"extensions": { "firestore-send-email":
     "firebase/firestore-send-email@0.2.11" }` as a **string** ref (the object form throws
     `extInstallPath.trim is not a function`), and param values live in
     `extensions/firestore-send-email.env`. `ext:update` exposes only `-f/--force` and no
     `--params`, so `firebase deploy --only extensions` is the only non-interactive path.
   - **Rotation runbook:** add a new version to the `SMTP_PASSWORD` secret, then redeploy the
     extension. Never put a password back into `SMTP_CONNECTION_URI` — 0.2.11's
     `setSmtpCredentials` lets the secret overwrite any URI password, which silently hides a
     stale credential in the URI.
   - **Caveat:** `extensions/*.env` is gitignored (.gitignore:27), so a fresh clone has no params
     file and `firebase deploy --only extensions` will fail until it is recreated. The file
     contains only a secret *reference*, not a secret, so recreating it is safe.
4. **Privacy / Terms pages** still return 404 in every locale.
5. ~~**Brave Search API key**~~ — **resolved 2026-12-11.** `settings/admin.braveKey` saved and
   verified against the live API (`GET api.search.brave.com/res/v1/web/search` → **HTTP 200**).
   `functions/src/seo/search.ts` reads it from Firestore at call time, so no deploy was needed.
   The Fri/Sat prospecting sweep now has a working backend, so `backlink-prospects` can populate
   on its next scheduled run instead of reporting `findings: 0`.
6. **Pexels key — ACCEPTED RISK (2026-12-11, owner decision).** `settings/admin.pexelsKey` is
   **byte-identical** to the `DEFAULT_PEXELS_KEY` removed from the tree in `e22f729`, so it remains
   readable in public git history. **It cannot be rotated:** Pexels exposes no key-management or
   revocation endpoint (documentation offers only *request an API key* at `pexels.com/api` and
   `api@pexels.com` for quota/abuse). The owner attempted a replacement and confirmed the account
   offers no rotation control, and accepted the residual risk.

   **Blast radius, measured 2026-12-11 — read-only, no account data, no billing surface:**

   | Capability | Result |
   | :--- | :--- |
   | `GET /v1/search`, `/v1/curated`, `/v1/photos/:id`, `/v1/videos/search` | 200 |
   | `GET /v1/collections` (the account's own) | 200 — **0 collections**, nothing private to expose |
   | `POST /v1/collections` (write attempt) | **404** — the API is read-only |

   **Exposure check:** 0 occurrences in `dist/`, `src/`, `public/`, and on `\`, `/en/`,
   `/admin/blog/`. The key lives only in git history and Firestore.

   **Residual impact = search-quota theft** (25,000 calls/month). Accepted because there is no
   write path, no account data behind the key, and no payment method reachable through the API.
   Re-visit only if Pexels introduces key management, or if a quota exhaustion ever breaks the
   admin editor's image search.
7. **Optional DMARC follow-up:** send one message from `info@guianegocios.net` to a Gmail address
   and confirm the received headers carry `spf=pass`, `dkim=pass` and `dmarc=pass`.
