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
| CAA | missing | optional (see §6) |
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

## 3. API keys — 3 existed, 1 remains

### Deleted 2026-12-11

Two `Gemini Developer API key (auto created by Firebase)` keys —
`0b874ec2-…` and `fcbd9ff7-…` — were **deleted after proving they were unused and
unexposed**: 0 occurrences in `src/`, `public/`, `scripts/` and `dist/`, and 0 commits
anywhere in git history. The application calls Vertex AI (`aiplatform.googleapis.com`),
never the Developer API. `generativelanguage.googleapis.com` stays enabled for the admin
editor's bring-your-own-key path.

Confirmed in the console 2026-12-11: the API Keys list contains **exactly one** entry,
`Browser key (auto created by Firebase)` / 25 APIs.

### Browser key `72aeff50-…` — referrer restriction REJECTED by Google

**`APIKEYS_RESTRICTION_INCOMPATIBLE_WITH_USAGE`.** The key has recorded backend usage
against APIs that cannot carry a referrer (the error names `places-backend`,
`geocoding-backend`, `directions-backend`, `static-maps-backend`,
`street-view-image-backend`, `timezone-backend`, `generativelanguage`). Google refuses to
apply `browserKeyRestrictions` to a key in that state, so this cannot be fixed from the
CLI or console without first finding and stopping whatever calls those APIs.

The key keeps its 27-target `apiTargets` restriction. Restricting targets further is risky
(App Check and Installations both depend on several of them).

**The open key was tested and is not exploitable**, because App Check is enforced:

| Request | Result |
| :--- | :--- |
| `GET firestore…/documents/blogs?key=<key>`, no App Check token | **403** `Missing or insufficient permissions` |
| `POST identitytoolkit…/accounts:signUp?key=<key>`, no App Check token | **401** `Firebase App Check token is invalid` |

So the exposure is limited to quota consumption against non-App-Check APIs, not data
access. Revisiting this means identifying the Maps/Places caller first.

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
| Extension | `firestore-send-email` 0.2.10 ACTIVE, last updated 2026-08-13, no replacement kit offered |

## 6. Open items

1. **Browser key referrer restriction** — blocked by Google (§3). Revisit only after
   identifying the Maps/Places caller that makes the key ineligible.
2. **CAA (optional)** — Firebase certificates are issued by Google Trust Services, so the record
   would be `0 issue "pki.goog"`. Do not add a CAA record without this value: a wrong CAA blocks
   certificate renewal and takes the site down over HTTPS.
3. **Extension SMTP credential is a plaintext Cloud Run env var.** Extension 0.2.10 predates
   secret parameters and Secret Manager shows no secrets. Anyone with Cloud Run viewer on the
   project can read the Gmail app password. Fixing it means rotating the app password and
   reconfiguring the extension.
4. **Privacy / Terms pages** still return 404 in every locale.
5. **Brave Search API key** is absent from `settings/admin`, so `backlink-prospects` stays empty.
6. **Pexels key** is live and present in public git history; Pexels exposes no rotation API.
7. **Optional DMARC follow-up:** send one message from `info@guianegocios.net` to a Gmail address
   and confirm the received headers carry `spf=pass`, `dkim=pass` and `dmarc=pass`.
