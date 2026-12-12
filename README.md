# ⚡ EnergiSync — Smart Campus Energy Management System

> A full-stack IoT-powered energy management platform that provides real-time monitoring, AI-driven insights, equipment control, tariff optimization, carbon tracking, and energy trading for smart campuses.

---

## 📋 Table of Contents

- [Project Overview](#project-overview)
- [Architecture](#architecture)
- [Features](#features)
- [Prerequisites](#prerequisites)
- [Project Structure](#project-structure)
- [Setup & Installation](#setup--installation)
  - [1. Clone the Repository](#1-clone-the-repository)
  - [2. Backend Setup](#2-backend-setup)
  - [3. Frontend (MobileApp) Setup](#3-frontend-mobileapp-setup)
- [Environment Variables](#environment-variables)
- [Running the Application](#running-the-application)
- [API Reference](#api-reference)
- [Tech Stack](#tech-stack)

---

## Project Overview

EnergiSync is a **smart campus energy management system** designed to:

- Monitor real-time power consumption across campus zones and equipment
- Let facility managers **remotely control equipment** (ON/OFF, temperature, speed, intensity)
- Use an **AI assistant** (powered by Google Gemini) to provide energy-saving insights and execute voice-like commands
- Optimize energy costs using **time-of-day tariff analysis**
- Track **carbon footprint**, manage **billing**, and simulate **peer-to-peer energy trading**
- Receive **live IoT telemetry** via MQTT from connected devices

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│              EnergiSync System                      │
│                                                     │
│  ┌──────────────┐        ┌───────────────────────┐  │
│  │  MobileApp   │◄──────►│  Backend API Server   │  │
│  │ (React+Vite) │ REST   │  (Node.js + Express)  │  │
│  │  Port: 5173  │        │      Port: 5000        │  │
│  └──────────────┘        └──────────┬────────────┘  │
│                                     │               │
│                          ┌──────────▼────────────┐  │
│                          │  MongoDB (Atlas/Local) │  │
│                          └───────────────────────┘  │
│                                     │               │
│                          ┌──────────▼────────────┐  │
│                          │     MQTT Broker        │  │
│                          │  (broker.hivemq.com)   │  │
│                          └───────────────────────┘  │
│                                     │               │
│                          ┌──────────▼────────────┐  │
│                          │    Google Gemini AI   │  │
│                          └───────────────────────┘  │
└─────────────────────────────────────────────────────┘
```

---

## Features

| Feature | Description |
|---|---|
| 📊 **Dashboard** | Live power, today's cost vs yesterday, projected monthly bill, 24h/7d/30d consumption split by tariff band, per-device share, one-click recommendations |
| 🔌 **Equipment Control** | Toggle ON/OFF, set temperature/speed/intensity, schedule ON/OFF times (one-off or daily) |
| 🗄️ **6-Month Usage History** | `npm run seed` generates 6 months of realistic `EquipmentUsage` sessions for the existing devices and an hourly roll-up used by every chart; live usage keeps appending every minute |
| 🤖 **Agentic AI Assistant** | Gemini function-calling: reads live data and **actually controls, schedules and optimises devices** server-side. Falls back to a built-in rule engine when no key / quota is available |
| 💡 **Energy Insights** | 7d / 30d / 90d / 6-month analytics: daily/weekly trends, hourly profile vs tariff, device comparison vs previous period, efficiency score, CSV export |
| 📈 **Tariff Optimization** | Data-driven optimiser (load shifting to off-peak, AC setpoint, idle devices) with ₹/month savings, Apply / Apply-All, **Autopilot** mode and an automation audit log |
| 🌿 **Carbon Footprint** | CO₂ from metered kWh (0.71 kg/kWh grid factor), 6-month trend vs target, per-device emissions |
| 💵 **Billing** | Monthly bills from metered usage with ToD energy charges, fixed charges, duty and GST; projected current bill; UPI QR payment |
| ⚡ **Energy Trade** | Simulated peer-to-peer energy trading |
| 📡 **IoT / MQTT** | Two-way sync: device telemetry updates state, server-side changes publish control commands |
| ⏰ **Scheduler** | Executes ON/OFF schedules every 20 s |

---

## Prerequisites

Make sure the following are installed on your machine before proceeding:

| Tool | Minimum Version | Download |
|---|---|---|
| **Node.js** | v18+ | [nodejs.org](https://nodejs.org) |
| **npm** | v9+ | Bundled with Node.js |
| **MongoDB** | Local v6+ or Atlas Cloud | [mongodb.com](https://www.mongodb.com) |
| **Git** | Any recent version | [git-scm.com](https://git-scm.com) |

> **Note:** A valid **Google Gemini API key** is required for the AI features. Get one free at [aistudio.google.com](https://aistudio.google.com).

---

## Project Structure

```
EnergiSync/
├── backend/                   # Node.js/Express API server
│   ├── controllers/           # Request handlers (equipment, AI, analytics, admin)
│   ├── models/                # Mongoose schemas
│   │   ├── Equipment.js       # Equipment schema (name, zone, power, schedule)
│   │   ├── EquipmentUsage.js  # Usage tracking (start/end time, kWh)
│   │   └── Zone.js            # Zone/area definitions
│   ├── routes/                # Express route definitions
│   │   ├── ai.js              # AI assistant + insights endpoints
│   │   ├── analytics.js       # Usage analytics endpoints
│   │   ├── equipment.js       # Equipment CRUD + control endpoints
│   │   └── zones.js           # Zone management endpoints
│   ├── services/
│   │   ├── aiService.js       # Google Gemini AI integration (chat, insights, optimization)
│   │   └── mqttManager.js     # MQTT broker client (HiveMQ)
│   ├── scripts/               # Utility/seed scripts
│   ├── scheduler.js           # Cron-like equipment scheduler (runs every 60s)
│   ├── simulator.js           # IoT device data simulator
│   ├── server.js              # App entry point
│   ├── package.json
│   └── .env                   # Backend environment variables (see below)
│
├── MobileApp/                 # React + Vite web frontend
│   ├── src/
│   │   ├── components/        # Reusable components (Sidebar, AI widget, etc.)
│   │   ├── context/
│   │   │   └── EnergyContext.jsx  # Global React context (equipment, power data)
│   │   ├── pages/             # Route-level page components
│   │   │   ├── Dashboard.jsx
│   │   │   ├── EquipmentControl.jsx
│   │   │   ├── TariffOptimization.jsx
│   │   │   ├── EnergyInsights.jsx
│   │   │   ├── CarbonFootprint.jsx
│   │   │   ├── Billing.jsx
│   │   │   ├── EnergyTrade.jsx
│   │   │   └── Settings.jsx
│   │   ├── mqttService.js     # Frontend MQTT client
│   │   ├── App.jsx            # Root component with routing
│   │   └── main.jsx           # React entry point
│   ├── device_listener.js     # Standalone IoT device listener
│   ├── vite.config.js
│   ├── package.json
│   └── .env                   # Frontend environment variables (see below)
│
└── README.md
```

---

## Setup & Installation

### 1. Clone the Repository

```bash
git clone https://github.com/bhanutejagoddanti/EnergySync-AI.git
cd EnergiSync
```

---

### 2. Backend Setup

```bash
cd backend
npm install
```

**Create the backend environment file:**

```bash
# Create backend/.env with the following content
```

```env
PORT=5000
MONGO_URI=mongodb://localhost:27017/energisync
MQTT_BROKER=mqtt://broker.hivemq.com
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_API_KEY_1=your_gemini_api_key_here
```

(Copy `backend/.env.example` for the full list.)

**Load devices and 6 months of usage history (first run):**

```bash
npm run seed:devices   # the 10 house devices (skip if you already have equipment)
npm run seed           # 6 months of EquipmentUsage sessions + hourly analytics roll-up
```

> See the [Environment Variables](#environment-variables) section for details on each variable.

**Start the backend server:**

```bash
npm run dev     # auto-restarts on changes (npm start in production)
npm test        # unit tests
```

You should see:
```
🚀 EnergiSync Backend API Server running on port 5000
✅ Connected to MongoDB Backend Database
📡 Connected to MQTT Broker: mqtt://broker.hivemq.com
✅ Subscribed to energysync/appliances/#
```

**Verify the server is running:**

```
GET http://localhost:5000/api/health
```

Expected response:
```json
{ "status": "active", "message": "EnergiSync Backend is running" }
```

---

### 3. Frontend (MobileApp) Setup

```bash
cd MobileApp
npm install
```

**Create the frontend environment file:**

```bash
# Create MobileApp/.env with the following content
```

```env
VITE_API_BASE_URL=http://localhost:5000
```

**Start the development server:**

```bash
npm run dev
```

The app will be available at: **http://localhost:5173**

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `5000` | Port for the Express API server |
| `NODE_ENV` | No | `development` | `production` hides internal error details and enables caching |
| `MONGO_URI` | **Yes** | — | MongoDB connection string (local or Atlas) |
| `CORS_ORIGINS` | No | allow all | Comma-separated list of allowed browser origins |
| `TZ` | No | system | Time zone for tariff bands and hourly/daily buckets (e.g. `Asia/Kolkata`) |
| `MQTT_ENABLED` | No | `true` | `false` runs without an MQTT broker |
| `MQTT_BROKER` | No | `mqtt://broker.hivemq.com` | MQTT broker URL |
| `GEMINI_API_KEY_1` … `_5` / `GEMINI_API_KEYS` | No | — | Gemini keys, rotated automatically on failure. Without keys the assistant uses its rule engine |
| `GEMINI_MODEL` | No | `gemini-3.1-flash-lite` | Preferred model; retired models are skipped automatically |
| `GEMINI_TIMEOUT_MS` | No | `15000` | Per-request Gemini timeout |
| `WEB_DIST` | No | `../MobileApp/dist` | Built web app the backend serves in production |

### Frontend (`MobileApp/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_BACKEND_URL` | Dev only | same origin | Backend URL for `npm run dev` (e.g. `http://localhost:5000`). Leave empty for production builds served by the backend |
| `VITE_BROKER_URL` | No | HiveMQ WSS | MQTT-over-WebSocket broker for live meter telemetry |
| `VITE_UPI_ID` / `VITE_UPI_NAME` | No | — | UPI payee used for the Billing page QR code |

> **Important:** All Vite environment variables **must** be prefixed with `VITE_` to be accessible in the browser.

---

## Running the Application

Once both are running, open the app in your browser:

| Service | URL |
|---|---|
| **Frontend** | http://localhost:5173 |
| **Backend API** | http://localhost:5000 |
| **Health Check** | http://localhost:5000/api/health |

### (Optional) Run the IoT Simulator

To simulate IoT device telemetry being published over MQTT:

```bash
# From the backend directory
node simulator.js
```

This publishes fake device payloads to `energysync/appliances/#` topics on the MQTT broker, which the backend listens to and logs.

---

## 🏫 University Campus Setup

EnergiSync models a campus as **Block → Floor → Room → Device**:

| Block | Contents |
|---|---|
| **A — Academic Block** | 4 floors · 3 classrooms + 1 faculty room per floor · corridors · lift |
| **B — Labs & Engineering** | Server room (essential), mechanical/electronics labs, 2 computer labs, seminar hall |
| **C — Library, Admin & Auditorium** | Central library, admin office, cafeteria, auditorium, conference, principal's office, EV chargers, water pump, street lights |
| **SQ — Staff Quarters** | The original house devices (Node-RED "EnergySync Comprehensive House" flow) |

171 campus devices (≈214 kW rated) are generated from `backend/config/campus.js`.

```bash
cd backend
npm run seed:campus   # create blocks/floors/rooms/devices (idempotent)
npm run seed          # 6 months of usage sessions + hourly roll-ups for every device
```

**Node-RED simulator** — `nodered/energisync-campus-flow.json` adds an *EnergiSync Campus* tab with one simulator per block (class timetable, occupancy, lights/ACs left on after class), block smart meters and a command handler:

```bash
node nodered/buildCampusFlow.js --deploy   # add/update the tab on http://localhost:1880
```

(or import the JSON via Node-RED menu → Import). MQTT topics: `energysync/campus/control/{id}` (commands), `energysync/campus/telemetry/{id}` (state), `energysync/campus/meter/{block}` (block kW). Devices changed from EnergiSync are left alone by the simulator for 10 minutes.

**Campus Devices page** — KPIs, block cards, search + floor/type/status/quick filters (after-hours waste, heavy loads, essential) kept in the URL, three views (Rooms, List with bulk selection, capacity Heatmap), a room drawer, and bulk actions (turn off/on, ACs → 24°C) on whatever the filters show. Essential and safety devices (server room, lifts, refrigerators) are never switched off or re-set in bulk.

**AI** understands locations: *"turn off all lights in Block A floor 2"*, *"set the ACs in Block B to 24 degrees"*, *"which block uses the most power?"*.

---

## API Reference

### Equipment

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/equipment` | All devices with live `currentWatts` |
| `POST` | `/api/equipment` | Create a device (`name`, `zone`, `type`, `power` in W) |
| `PUT` | `/api/equipment/:id` | Update status / value / schedule / properties |
| `DELETE` | `/api/equipment/:id` | Delete a device and its history |
| `GET` | `/api/equipment/usage/monthly` | Month-to-date usage summary per device |

### Analytics

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/analytics/summary?range=` | Totals, cost, CO₂, peak share, efficiency score, today vs yesterday, projected bill |
| `GET` | `/api/analytics/timeseries?range=&interval=&equipmentId=` | kWh/₹/CO₂ buckets (hour/day/week/month) split by tariff band |
| `GET` | `/api/analytics/hourly-profile?days=` | Average kWh per hour of day with tariff overlay |
| `GET` | `/api/analytics/devices?range=` | Per-device kWh, cost, peak share, change vs previous period |
| `GET` | `/api/analytics/billing?months=` | Monthly bills with charge breakdown + projection |
| `GET` | `/api/analytics/carbon-stats` | Carbon stats + 6-month trend |
| `GET` | `/api/analytics/tariff` | ToD tariff windows and current band |
| `GET` | `/api/analytics/export.csv?range=` | CSV report |

`range` is one of `today`, `24h`, `48h`, `7d`, `14d`, `30d`, `90d`, `180d`, `mtd`.

### Optimizer

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/optimizer/recommendations` | Ranked, executable recommendations with ₹/month savings |
| `POST` | `/api/optimizer/apply/:id` | Apply one recommendation |
| `POST` | `/api/optimizer/apply-all` | Apply all open recommendations |
| `GET` / `PUT` | `/api/optimizer/settings` | `autoOptimize` (Autopilot), `comfortMinAcTemp`, `monthlyBudget`, `carbonTargetKg` |
| `GET` | `/api/optimizer/log` | Audit log of AI / optimizer / scheduler actions |

### AI

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/ai/chat` | `{ message, history }` → `{ text, actions, engine }`. Actions are executed server-side |
| `GET` | `/api/ai/insight` | One-line data-grounded insight |
| `POST` | `/api/ai/advice` | Tariff optimisation advice grounded in the optimiser's results |

Try: *"How much have I spent this month?"*, *"Optimise my bill"*, *"Turn off the living room AC"*, *"Set the AC to 24 degrees"*, *"Schedule the EV charger at 11 pm daily"*, *"Enable autopilot"*.

### Campus

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/campus/overview` | Block → floor → room tree with live kW, devices on, kWh today, after-hours waste |
| `GET` | `/api/campus/blocks?range=` | kWh / cost per block and floor |
| `POST` | `/api/campus/bulk` | `{ ids \| filter: { block, floor, room, roomType, category, status, q }, action: ON\|OFF\|SET, value }` |

### Zones

| Method | Endpoint | Description |
|---|---|---|
| `GET` / `POST` | `/api/zones` | List / create zones |
| `DELETE` | `/api/zones/:id` | Delete a zone |

---

## Production Deployment (Docker — one container, one port)

Everything runs in **one container** behind an **nginx reverse proxy** on port 8080; processes are supervised (auto-restart):

| Path | Server |
|---|---|
| `http://localhost:8080/` | Website (React build, served by nginx) |
| `http://localhost:8080/api/` | Backend API — Express, AI agent, autopilot, scheduler, MQTT bridge |
| `http://localhost:8080/nodered/` | Node-RED campus simulator (editor + websocket) |

The database is **MongoDB Atlas** — `MONGO_URI` (and Gemini keys, MQTT broker) are read from `backend/.env`.

```bash
docker compose up --build -d          # build + start
docker compose logs -f                # all server logs
docker compose exec energisync supervisorctl status
docker compose down                   # stop
```

Seed Atlas from inside the container (only needed for a fresh database):

```bash
docker compose exec energisync sh -c "cd /app/backend && npm run seed:campus && npm run seed"
```

Files: `Dockerfile`, `docker-compose.yml`, `docker/nginx.conf` (reverse proxy), `docker/supervisord.conf`, `docker/entrypoint.sh`. The Node-RED flow for the container is generated with `node nodered/buildCampusFlow.js --docker`; set `NODERED_RESET_FLOWS=true` to reinstall it over the saved one.

Hardening included: Helmet security headers, gzip, rate limiting (stricter on `/api/ai`), JSON body limit, input validation, central error handler, 503 while the DB reconnects, graceful shutdown, container health check covering all three servers.

---

## Tech Stack

### Backend
- **Runtime:** Node.js
- **Framework:** Express.js v5
- **Database:** MongoDB with Mongoose ODM
- **AI:** Google Generative AI SDK (Gemini, with multi-key fallback)
- **IoT:** MQTT.js (HiveMQ public broker)
- **Config:** dotenv

### Frontend
- **Framework:** React 19
- **Build Tool:** Vite 5
- **Routing:** React Router DOM v7
- **Charts:** Recharts
- **Icons:** Lucide React
- **MQTT:** MQTT.js (browser client)
- **AI (client-side):** Google Generative AI SDK

---

## 📄 License

This project is for academic/educational purposes.