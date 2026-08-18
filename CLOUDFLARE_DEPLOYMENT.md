# Edtho — Cloudflare Free Deployment & Operations Guide

This guide walks you through deploying the **Edtho Private Notepad** to **Cloudflare's Free Tier** using **Cloudflare Workers** + **Cloudflare Static Assets** with your existing **MongoDB Atlas Free Tier (M0)** database.

---

## 1. Prerequisites
- A free **Cloudflare account** (already set up).
- **Node.js** (v20 or higher) installed locally.
- Access to your **MongoDB Atlas** cluster (ensure `0.0.0.0/0` is allowed in Atlas Network Access).

---

## 2. Architecture Overview

```mermaid
graph TD
    Client[Web Browser / User]
    
    subgraph Cloudflare Global Network (Edge)
        CF_Edge[Cloudflare CDN & DDoS Protection]
        Assets[Static Assets: HTML, CSS, JS from /public]
        Worker[Cloudflare Worker: src/worker.js - Hono API]
    end
    
    subgraph Database
        Atlas[(MongoDB Atlas M0 - Free Tier)]
    end
    
    Client --> CF_Edge
    CF_Edge -->|Static files & SPA routes| Assets
    CF_Edge -->|/api/* requests| Worker
    Worker -->|Node.js compat TCP/TLS| Atlas
```

- **Free Tier Allowance**: 100,000 requests/day for Workers, unlimited static asset bandwidth, 0ms cold starts.
- **Cost**: $0.00 / month forever.

---

## 3. Step-by-Step Deployment Guide

### Step 1: Log in to Cloudflare from Terminal
Run the following command in your terminal. A browser window will open asking you to authorize Wrangler:
```powershell
npx wrangler login
```

---

### Step 2: Set Your Production Environment Secrets
Cloudflare Workers stores sensitive variables securely as encrypted secrets. Run each command below in PowerShell. Wrangler will prompt you to paste the value:

```powershell
npx wrangler secret put MONGODB_URI
# Cloudflare Workers requires the direct standard connection string (non-SRV) format:
# mongodb://eduthoadmin:<password>@ac-tsquoxi-shard-00-00.shlpbd1.mongodb.net:27017,ac-tsquoxi-shard-00-01.shlpbd1.mongodb.net:27017,ac-tsquoxi-shard-00-02.shlpbd1.mongodb.net:27017/edutho?ssl=true&replicaSet=atlas-6jo7wt-shard-0&authSource=admin

npx wrangler secret put CRYPTO_ACCESS_TOKEN_KEY
# Paste your 64-character hex key

npx wrangler secret put CRYPTO_IV
# Paste your 32-character hex IV

npx wrangler secret put ADMIN_KEY
# Paste your admin secret key

npx wrangler secret put NODE_ENV
# Enter: production
```

> [!TIP]
> You can also view or edit these secrets anytime in the **Cloudflare Dashboard** under:  
> **Workers & Pages** $\rightarrow$ **edtho-notepad** $\rightarrow$ **Settings** $\rightarrow$ **Variables and Secrets**.

---

### Step 3: Deploy to Cloudflare
Deploy your application with a single command:
```powershell
npm run cf:deploy
```
*(Or `npx wrangler deploy`)*

Once complete, Wrangler will print your live URL (e.g. `https://edtho-notepad.<your-subdomain>.workers.dev`).

---

## 4. Local Development & Testing

To run and test the Cloudflare Worker locally with live reload:
```powershell
npm run cf:dev
```
- Local server will run at: `http://localhost:8787`
- Local environment variables are read automatically from `.dev.vars`.

---

## 5. Helpful Commands Reference

| Action | Command |
| :--- | :--- |
| **Deploy to Cloudflare** | `npm run cf:deploy` |
| **Run Locally** | `npm run cf:dev` (runs at `http://localhost:8787`) |
| **View Live Real-Time Logs** | `npm run cf:tail` |
| **Check Wrangler Version / Info** | `npx wrangler whoami` |

---

## 6. (Optional) Custom Domain Setup

To link your own domain (e.g., `edtho.com` or `notepad.yourdomain.com`):
1. Go to the [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. Navigate to **Workers & Pages** $\rightarrow$ Click on **`edtho-notepad`**.
3. Go to **Settings** $\rightarrow$ **Domains & Routes** $\rightarrow$ Click **Add Custom Domain**.
4. Type your domain/subdomain and click **Add Domain**.
5. Cloudflare will automatically provision a free SSL/TLS certificate and route traffic instantly.
