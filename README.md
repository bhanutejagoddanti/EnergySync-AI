# ⚡ EnergiSync — AI Energy Manager for Smart Campuses

EnergiSync monitors every device on a university campus, finds wasted energy in its usage history, and lets an **AI assistant** and an **autopilot** switch devices to cut the electricity bill under **time-of-day (ToD) tariffs**.

> Demo campus: **3 blocks · 48 rooms · 181 devices · 6 months of usage history**

![Dashboard](docs/screenshots/dashboard.png)

---

## ✨ What it does

| | Feature | In one line |
|---|---|---|
| 📊 | **Live dashboard** | Live kW, today's cost, projected bill, usage split by tariff band |
| 🏫 | **Campus explorer** | Block → Floor → Room → Device with filters, heatmap and bulk on/off |
| 🤖 | **AI assistant** | Chat that *acts*: "turn off all lights in Block A", "optimise my bill" |
| ⚖️ | **Autopilot** | Keeps load under a kW limit and moves heavy loads out of peak hours |
| 💡 | **Insights & billing** | Trends, hourly pattern vs tariff, monthly bills with GST, carbon footprint |
| 📡 | **IoT simulator** | Node-RED campus that talks to the app over MQTT, like real devices |

---

## 📸 Screenshots

| Campus explorer | Live heatmap |
|---|---|
| ![Campus devices](docs/screenshots/campus-devices.png) | ![Heatmap](docs/screenshots/campus-heatmap.png) |
| **Room control** | **AI assistant** |
| ![Room panel](docs/screenshots/room-panel.png) | ![AI chat](docs/screenshots/ai-chat.png) |
| **Tariff optimizer & autopilot** | **Energy insights** |
| ![Tariff optimizer](docs/screenshots/tariff-optimizer.png) | ![Insights](docs/screenshots/energy-insights.png) |
| **Billing** | **Carbon footprint** |
| ![Billing](docs/screenshots/billing.png) | ![Carbon](docs/screenshots/carbon.png) |

**Node-RED campus simulator** — Main → Block → Level → Room → Device, each device showing its live state:

![Node-RED](docs/screenshots/nodered.png)

---

## 🚀 Run it (Docker — recommended)

You need **Docker** and a **MongoDB Atlas** database (free tier works).

```bash
# 1. Get the code
git clone https://github.com/bhanutejagoddanti/EnergySync-AI.git
cd EnergySync-AI

# 2. Add your settings
cp backend/.env.example backend/.env
#    then edit backend/.env: set MONGO_URI (Atlas) and, optionally, GEMINI_API_KEY_1

# 3. Start everything (one container)
docker compose up --build -d

# 4. First run only: create the campus and 6 months of history in your database
docker compose exec energisync sh -c "cd /app/backend && npm run seed:campus && npm run seed"
```

Open **http://localhost:8080**

| URL | What |
|---|---|
| `http://localhost:8080/` | Website |
| `http://localhost:8080/api/health` | Backend API |
| `http://localhost:8080/nodered/` | Node-RED simulator |

Stop it with `docker compose down`.

> No Gemini key? The assistant still works using its built-in command engine.

---

## 🛠️ Run without Docker (development)

```bash
# Backend  → http://localhost:5000
cd backend && npm install && cp .env.example .env   # set MONGO_URI
npm run seed:campus && npm run seed                 # first run only
npm run dev

# Frontend → http://localhost:5173   (in a second terminal, from the repo root)
cd MobileApp && npm install && cp .env.example .env # VITE_BACKEND_URL=http://localhost:5000
npm run dev

# Node-RED simulator (Node-RED running on :1880; from the repo root)
node nodered/buildCampusFlow.js --deploy
```

Run the tests with `cd backend && npm test`.

---

## 🧠 How it works

```
 Browser ──► nginx :8080 ──┬── /          React website
                           ├── /api/      Node.js backend ──► MongoDB Atlas
                           │                   │  └────────► Google Gemini (AI tools)
                           └── /nodered/  Node-RED ◄──MQTT──► HiveMQ ◄──MQTT── backend
```

- **Every hour is priced by its tariff band** — Off-peak 22–06 ₹4 · Normal ₹6.5 · Peak 09–12 & 18–22 ₹8.5. A recorder adds each device's kWh and ₹ to an hourly table every minute.
- **Optimizer** finds money to save from the last 30 days: shift EV chargers/pumps/heaters to 22:00 (`peak kWh × ₹4.5`), raise ACs to 24°C (~6% per °C), switch off devices left on after hours.
- **Autopilot** checks every 30 s: if load is over the limit it defers flexible loads → turns down ACs/lights/fans → switches off non-essentials. Server room, lifts and fridges are never touched.
- **AI assistant** — Gemini gets a system prompt with the live tariff and campus layout plus **15 tools** (read usage, control devices/rooms/blocks, schedule, optimise, set autopilot). The backend runs the tools and Gemini explains what changed. Every automatic action also appears in the chat.
- **Efficiency score** = `100 − 80 × peak share + 20 × off-peak share` (minus a penalty if usage grew).

---

## 🧰 Tech stack

**Frontend** React 19 · Vite · Recharts · **Backend** Node.js 20 · Express 5 · Mongoose · **Database** MongoDB Atlas · **AI** Google Gemini (function calling) · **IoT** MQTT · Node-RED · **Deploy** Docker · nginx · supervisord

---

## 📁 Project structure

```
backend/      Express API: routes, services (analytics, optimizer, AI, MQTT), models, seed scripts, tests
MobileApp/    React website (pages, AI chat widget, campus explorer)
nodered/      Node-RED flow generator + generated campus flows
docker/       nginx reverse proxy, supervisord, entrypoint
Dockerfile    One image with backend + website + Node-RED
```

## ⚙️ Settings (`backend/.env`)

| Variable | Needed | Example |
|---|---|---|
| `MONGO_URI` | **yes** | `mongodb+srv://user:pass@cluster.mongodb.net/energisync` |
| `GEMINI_API_KEY_1` … `_5` | optional | your Google AI Studio key(s) |
| `MQTT_BROKER` | optional | `mqtt://broker.hivemq.com` |
| `TZ` | optional | `Asia/Kolkata` |

## 🔌 Main API

`/api/equipment` devices · `/api/campus/overview` campus tree · `/api/campus/bulk` bulk control · `/api/analytics/*` summary, timeseries, billing, carbon, CSV export · `/api/optimizer/*` recommendations, autopilot, load · `/api/ai/chat` assistant

---

**Built for a hackathon** — usage history is simulated from realistic campus timetables; real meters and smart plugs plug in over MQTT.
