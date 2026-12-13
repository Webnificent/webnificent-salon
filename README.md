# Webnificent Salon

Multi-tenant salon booking and management platform. One deployment serves every salon. Each salon gets:

- a booking page at `https://<platform-domain>/<salon-slug>`
- an embeddable widget for an existing website (`<script src="https://<platform-domain>/widget.js" data-salon="<slug>"></script>`)
- an optional custom booking domain such as `book.sarahshair.co.uk`
- its own dashboard at `/app`, with staff logins and roles

Platform administrators use `/admin`. Customers manage bookings through emailed links or their account at `/<slug>/account`.

## Stack

| Part | Choice |
|---|---|
| App | Next.js 16 (App Router, server actions), React 19, TypeScript, Tailwind v4 |
| Database | PostgreSQL 16, plain SQL migrations in `db/migrations` |
| Tenant isolation | Postgres row-level security on every salon table, enforced for the `wn_app` role |
| Double bookings | `staff_busy` exclusion constraint (GiST), so two bookings can never overlap for one staff member, even under race conditions |
| Auth | Argon2 passwords, TOTP MFA, hashed session tokens, lockout after failed attempts |
| Payments | Stripe (subscriptions, Checkout deposits and payment links, self-serve Connect onboarding for salon payouts) |
| Email / SMS | Resend / Twilio, or console output in development |

`src/core` holds the parts that are not salon-specific (tenancy, auth, RBAC, plan feature flags, billing, notifications, jobs). It is written so another Webnificent SaaS product (for example the driving-school software) can reuse it with its own domain folder next to `src/salon`.

## Running locally

Requires Node 22+, pnpm 10 and PostgreSQL 16.

```bash
pnpm install
sudo -u postgres psql -v owner_pw="'wn_owner_dev'" -v app_pw="'wn_app_dev'" -f db/bootstrap.sql
cp .env.example .env          # then set SESSION_SECRET to the output of: openssl rand -hex 32
pnpm migrate
pnpm seed                     # demo salon + platform admin
pnpm dev                      # http://localhost:3000
pnpm worker                   # in another terminal: reminders, hold expiry, trial expiry
```

Demo logins after `pnpm seed`:

| Who | Email | Password |
|---|---|---|
| Salon owner (Demo Hair Studio) | owner@demo.test | Demo-salon-pass-1 |
| Platform admin | admin@webnificent.test | Webnificent-admin-1 (must set up MFA on first login in production) |

Public booking page: http://localhost:3000/demo-studio

Tests (use a separate `webnificent_test` database, created automatically): `pnpm test`. Type check: `pnpm typecheck`.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Connection as `wn_owner` (migrations, worker, admin and auth work) |
| `APP_DATABASE_URL` | yes | Connection as `wn_app` (salon data, row-level security applies) |
| `APP_URL` | yes | Public base URL, e.g. `https://app.webnificent.co.uk` |
| `PLATFORM_HOSTS` | yes | Comma-separated hostnames that are the platform itself. Any other host is treated as a salon custom domain |
| `SESSION_SECRET` | yes | 32+ random characters. Used to encrypt MFA secrets; changing it invalidates them |
| `CRON_SECRET` | yes | Bearer token for `/api/cron/run` |
| `STRIPE_SECRET_KEY` | no | Blank = test mode with a built-in fake payment page |
| `STRIPE_WEBHOOK_SECRET` | with Stripe | Signing secret for the platform webhook endpoint |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | with Stripe | Signing secret for the Connect webhook endpoint |
| `EMAIL_PROVIDER` | no | `console` (default) or `resend` |
| `RESEND_API_KEY`, `EMAIL_FROM` | with Resend | |
| `SMS_PROVIDER` | no | `console` (default) or `twilio` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | with Twilio | |
| `DB_POOL_SIZE` | no | Default 10 |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | no | Override the seeded platform admin |

## Deploying

1. Provision PostgreSQL 16 (managed is fine, e.g. a UK/EU region). Run `db/bootstrap.sql` once as an admin user, then `pnpm migrate` on each release.
2. Build and run the web app: `pnpm build && pnpm start` (any Node host or container).
3. Background jobs: either run `pnpm worker` as a long-lived process, or call `POST /api/cron/run` with `Authorization: Bearer $CRON_SECRET` every minute from a scheduler.
4. Set `NODE_ENV=production`. In production, cookies are `Secure` and platform admins must enable MFA.

### Stripe

Until `STRIPE_SECRET_KEY` is set, everything runs in **test mode**: deposits use a built-in test checkout and "Set up card payments" opens a pretend Stripe sign-up, so the whole flow can be tried without keys.

To go live:

1. In Stripe, turn on **Connect** for the Webnificent account (Settings → Connect). Choose "Platform", and allow salons to use the **full Stripe dashboard** and pay their own Stripe fees.
2. Copy the secret key into `STRIPE_SECRET_KEY`.
3. Create two webhook endpoints, both pointing to `https://<platform-domain>/api/stripe/webhook`:
   - one for your account events (`checkout.session.completed`, `customer.subscription.*`, `invoice.*`), secret in `STRIPE_WEBHOOK_SECRET`
   - one for Connect events ("Events on connected accounts": `account.updated`, `account.application.deauthorized`, `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`), secret in `STRIPE_CONNECT_WEBHOOK_SECRET`

How salons get paid (self-serve, Stripe Connect):

- In **Settings → Card payments**, the salon owner presses **Set up card payments**. Webnificent creates a Stripe account for the salon and sends them to Stripe's hosted sign-up (business details, bank account, ID). When they come back, the status shows **Live** and online deposits switch on.
- Client payments (deposits and the "card payment link" on an appointment) are direct charges on the salon's own Stripe account. Money goes straight to the salon, Stripe's fee is taken by Stripe, and Webnificent takes no commission. Refunds are made on the salon's account.
- Until a salon's account can take cards, online deposits are not offered on its booking page.

### Custom booking domains

1. The salon adds the domain under **Booking site** in their dashboard (Professional plan and above).
2. The page shows two DNS records to create: `CNAME book.theirsalon.co.uk → <platform domain>` and a `TXT _webnificent.book.theirsalon.co.uk` ownership token.
3. They press **Check DNS**. Once the TXT record matches, the domain goes live.
4. Your host must issue TLS for that hostname (e.g. Vercel/Netlify domain API, Caddy on-demand TLS, or Cloudflare for SaaS).

Requests to a custom domain show only that salon's booking pages; the dashboard always stays on the platform domain.

## Security notes

- Every salon table carries `salon_id` with row-level security. The web app sets the current salon per request inside a transaction (`withTenant`), and the app role cannot bypass the policies. `tests/isolation.test.ts` checks cross-salon reads and writes are refused.
- Salons cannot change their own plan, subscription status or SMS credits; those columns are not granted to the app role.
- Audit log records sign-ins, MFA changes, plan changes, refunds, data exports and admin actions.
- Customer data export and deletion are available per client (GDPR).
