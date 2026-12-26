# FamApp Payment Gateway (`famapp-gateway`)

Self-hosted FamApp (FamPay) UPI payment gateway integrated with **Luxe Store**.

## Features
- Exact `.env`-driven configuration (`API_KEY`, `UPI_ID`, `MERCHANT_NAME`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `FREEMODEL_API_KEYS`, `LUXE_WEBHOOK_URL`, `LUXE_WEBHOOK_SECRET`).
- Dual verification:
  1. **Gmail IMAP Poller** (`INBOX` + `[Gmail]/Spam`) via Google App Password (`EMAIL_POLL_SECONDS`).
  2. **Android MacroDroid Webhook** (`POST /api/webhook/notification`).
  3. **Optional AI Fallback Parser** (`freemodel.in`) when notification/email copy doesn't match regex.
- **Luxe Store Auto-Checkout Bridge**: Automatically forwards every verified credit to `LUXE_WEBHOOK_URL` (`gateway-free-upi`) so orders confirm in Supabase with zero manual approval.
- **cPanel Passenger + Cron Ready**: Mounts routes on both `/` and `BASE_PATH` (`/famapp-gateway`) and provides `/api/cron/poll-email` for cPanel Cron Jobs.

## Setup
```bash
cd famapp-gateway
npm install
cp .env.example .env
# Edit .env with your UPI_ID, GMAIL_USER, GMAIL_APP_PASSWORD, and LUXE_WEBHOOK_SECRET
npm start
```
