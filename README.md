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
| 📊 **Dashboard** | Live power consumption, zone-wise breakdown, active equipment overview |
| 🔌 **Equipment Control** | Toggle ON/OFF, set temperature/speed/intensity, schedule future activation |
| 🤖 **AI Assistant** | Chat-based energy advisor powered by Google Gemini; can issue equipment commands |
| 💡 **Energy Insights** | AI-generated energy-saving recommendations based on live data |
| 📈 **Tariff Optimization** | Time-of-day tariff analysis with AI advice on load shifting |
| 🌿 **Carbon Footprint** | CO₂ emission tracking and reduction suggestions |
| 💵 **Billing** | Automated energy bill calculation with usage history |
| ⚡ **Energy Trade** | Simulated peer-to-peer energy trading between campus units |
| 📡 **IoT / MQTT** | Real-time telemetry ingestion from connected devices via HiveMQ |
| ⏰ **Scheduler** | Automated equipment scheduling (runs every 60 seconds) |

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

GEMINI_MODEL=gemini-2.5-flash
GEMINI_API_KEY_1=your_gemini_api_key_here
GEMINI_API_KEY_2=your_gemini_api_key_here
GEMINI_API_KEY_3=your_gemini_api_key_here
GEMINI_API_KEY_4=your_gemini_api_key_here
GEMINI_API_KEY_5=your_gemini_api_key_here
```

> See the [Environment Variables](#environment-variables) section for details on each variable.

**Start the backend server:**

```bash
node server.js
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
| `MONGO_URI` | **Yes** | — | MongoDB connection string. Use `mongodb://localhost:27017/energisync` for local or your **MongoDB Atlas** connection string for cloud |
| `MQTT_BROKER` | No | `mqtt://broker.hivemq.com` | MQTT broker URL for IoT device telemetry. Uses public HiveMQ broker by default |
| `GEMINI_API_KEY_1` … `GEMINI_API_KEY_5` | **Yes** (for AI) | — | Up to 5 Google Gemini API keys. If one key fails or hits its quota, the backend automatically retries with the next key. Get keys free at [aistudio.google.com](https://aistudio.google.com) |
| `GEMINI_API_KEYS` | No | — | Alternative: comma-separated list of Gemini keys instead of `GEMINI_API_KEY_n` |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model used by the AI assistant |

### Frontend (`MobileApp/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_API_BASE_URL` | No | `http://localhost:5000` | Base URL of the backend API server |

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

## API Reference

### Equipment

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/equipment` | Get all equipment |
| `POST` | `/api/equipment` | Create new equipment |
| `PATCH` | `/api/equipment/:id/status` | Toggle equipment ON/OFF |
| `PATCH` | `/api/equipment/:id` | Update equipment properties |
| `DELETE` | `/api/equipment/:id` | Delete equipment |

### Zones

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/zones` | Get all zones |
| `POST` | `/api/zones` | Create a new zone |

### AI

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/ai/chat` | Chat with the AI assistant |
| `GET` | `/api/ai/insights` | Get AI-generated energy insights |
| `GET` | `/api/ai/optimize` | Get tariff optimization advice |

### Analytics

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/analytics/usage` | Get equipment usage history |
| `GET` | `/api/analytics/summary` | Get power consumption summary |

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