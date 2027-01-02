# VeriWA

![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)
![Gemini API](https://img.shields.io/badge/Gemini_API-2.5_Flash-4285F4?logo=googlegemini&logoColor=white)
![Tavily](https://img.shields.io/badge/Tavily-Search_Grounding-111827)
![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-10.15-F69220?logo=pnpm&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-5-6E9F18?logo=vitest&logoColor=white)

## About

**Problem it solves:** WhatsApp users frequently receive forwarded scams, phishing links, disguised `.apk`/`.exe` malware, and viral hoaxes, but verifying them usually forces people to leave the app and check manually. VeriWA runs as a stateless hybrid verification bot right inside WhatsApp—combining deterministic security checks (magic bytes, redirect expansion, Safe Browsing, MalwareBazaar, and PII masking) with real-time web-grounded Gemini multimodal analysis and post-processing guardrails.

**How to use it:** Forward any suspicious text message, link, image, voice note/audio, or document directly to the connected WhatsApp number in a private chat. VeriWA replies automatically in plain Indonesian with:
- **Status** (`Berbahaya`, `Mencurigakan`, or `Tidak ditemukan indikasi`)
- **Kategori** and **Skor Risiko** (`0–100`) with **Confidence**
- **Alasan**, **Saran Tindakan**, and **Sumber Terverifikasi**

## APIs & Keys Required Before Installation

Collect these keys and values before configuring `.env`:

| Service | `.env` Variable(s) | Requirement | Where to Get It |
| :--- | :--- | :--- | :--- |
| **GOWA** (WhatsApp Gateway) | `GOWA_BASE_URL`, `GOWA_WEBHOOK_SECRET`, `GOWA_BASIC_USER`, `GOWA_BASIC_PASS` | **Required** | Self-hosted via [aldinokemal/go-whatsapp-web-multidevice](https://github.com/aldinokemal/go-whatsapp-web-multidevice). Generate a random hex secret for `GOWA_WEBHOOK_SECRET` and set the same value in GOWA as `WHATSAPP_WEBHOOK_SECRET`. |
| **Google Gemini API** | `GEMINI_API_KEY` *(optional: `GEMINI_MODEL`, default `gemini-2.5-flash`)* | **Required** (for AI analysis) | [Google AI Studio — API Keys](https://aistudio.google.com/apikey) |
| **Tavily Search API** | `TAVILY_API_KEY` | **Required** (for AI search grounding) | [Tavily Dashboard](https://app.tavily.com) |
| **Google Safe Browsing API v5** | `GOOGLE_SAFE_BROWSING_API_KEY` | Optional *(skipped when empty)* | Enable **Safe Browsing API** in [Google Cloud Console](https://console.cloud.google.com/apis/library/safebrowsing.googleapis.com) |
| **MalwareBazaar API** | `MALWAREBAZAAR_AUTH_KEY` | Optional *(skipped when empty)* | [abuse.ch Auth Portal](https://auth.abuse.ch/) |

## Installation

1. **Clone the repository (`simply` branch):**

   ```bash
   git clone -b simply https://github.com/Drewron0/VeriWA-AI.git
   cd VeriWA-AI
   ```

2. **Install dependencies:**

   ```bash
   pnpm install --frozen-lockfile
   ```

3. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   Fill in the keys collected above (`GOWA_WEBHOOK_SECRET`, `GOWA_BASE_URL`, `GOWA_BASIC_USER`, `GOWA_BASIC_PASS`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, plus any optional keys).

4. **Point GOWA's webhook to VeriWA:**

   Set GOWA's webhook URL to `http://<veriwa-host>:3000/webhook/gowa` with `WHATSAPP_WEBHOOK_SECRET` matching `GOWA_WEBHOOK_SECRET`.

5. **Run the server:**

   ```bash
   # Development (watch mode)
   pnpm run dev

   # Production
   pnpm run build
   pnpm start
   ```

   Or deploy with Docker:

   ```bash
   docker compose -f docker-compose.prod.yml up -d
   ```

## Architecture

VeriWA uses a **package-by-feature** architecture with no barrel `index.ts` files. Each feature owns its `*.types.ts`, `*.service.ts`, focused core modules, and swappable `*.client.ts` adapters, connected by direct sequential `VerificationState` steps.

```text
src/
├── app.ts                      # Express app setup and middleware wiring
├── index.ts                    # Server entrypoint and required env startup check
├── shared/                     # Minimal cross-cutting utilities (error handler)
└── features/
    ├── webhook/                # GOWA webhook ingress, HMAC check, rate limit, dedup, outbound client
    ├── preprocess/             # Normalization, PII masking, file & URL inspection, rule scoring, routing
    ├── ai-verification/        # Swappable Gemini + Tavily clients, prompts, 2-step AI verification
    ├── verification/           # Direct VerificationState steps, guardrail, WhatsApp reply formatter
    └── evaluation/             # Real-data baseline comparison CLI and evaluation metrics
```
