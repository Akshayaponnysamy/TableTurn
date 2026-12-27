# 🍽️ TableTurn – Restaurant Ordering & Kitchen Management System

A multi-outlet restaurant management platform designed to streamline order processing, menu management, kitchen operations, and restaurant workflows.

## 🚀 Project Overview

TableTurn is a restaurant technology solution developed for **Shree Annapoorna Foods Pvt. Ltd.**

The platform aims to simplify restaurant operations across multiple outlets by providing centralized management, efficient order processing, and real-time kitchen coordination.

The system is being developed with a scalable architecture supporting multiple companies, outlets, and staff roles.

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 18, TypeScript |
| Backend | Node.js 22, Express.js, TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | JWT |
| Password Security | bcryptjs |
| Real-time Communication | Socket.io |
| Background Jobs | Redis, BullMQ |
| Deployment | Docker, Render |
| Version Control | Git, GitHub |

## 🏗️ Backend Architecture

The backend follows a modular architecture with separate responsibilities for routes, controllers, middleware, database access, and utilities.

```text
backend/
├── prisma/
│   ├── migrations/
│   ├── schema.prisma
│   └── seed.ts
│
├── src/
│   ├── controllers/
│   │   ├── auth.controller.ts
│   │   ├── outlet.controller.ts
│   │   ├── staff.controller.ts
│   │   └── station.controller.ts
│   │
│   ├── middleware/
│   │   ├── auth.ts
│   │   └── authorize.ts
│   │
│   ├── routes/
│   │   ├── auth.routes.ts
│   │   ├── outlet.routes.ts
│   │   ├── staff.routes.ts
│   │   └── station.routes.ts
│   │
│   ├── lib/
│   ├── tests/
│   ├── types/
│   ├── utils/
│   ├── app.ts
│   └── server.ts
│
├── Dockerfile
├── package.json
└── tsconfig.json
```

## ✅ Implemented Features

### 1. Multi-Tenant Database Architecture
- Company, Outlet, Station, and Staff models.
- Company-level data isolation.
- Outlet-to-company relationship enforcement.
- Unique outlet codes within each company.
- Database migrations using Prisma.

### 2. Authentication & Authorization
- JWT-based authentication.
- Secure password hashing using bcryptjs.
- Protected API routes.
- Role-based access control.

### 3. Staff Roles

The system supports six staff roles:

| Role | Description |
|---|---|
| OWNER | Full system access |
| ADMIN | Outlet, staff, and station management |
| MANAGER | Staff and station management |
| CAPTAIN | Order-related permissions |
| KITCHEN | Kitchen operations permissions |
| CASHIER | Billing and refund permissions |

### 4. Outlet Management
- Retrieve all company outlets.
- Retrieve an outlet by ID.
- Prevent cross-company data access.

### 5. Staff Management
- Retrieve company staff.
- Enforce role-based permissions.
- Restrict access to unauthorized users.

### 6. Kitchen Station Management
- Create kitchen stations.
- Retrieve stations.
- Retrieve individual stations.
- Update station details.
- Deactivate stations.

## 🔗 API Endpoints

Base URL:

`http://localhost:5000/api/v1`

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Backend health check |
| GET | `/health` | API health check under `/api/v1` |
| POST | `/auth/login` | Staff login |
| GET | `/outlets` | Retrieve company outlets |
| GET | `/outlets/:id` | Retrieve outlet by ID |
| GET | `/staff` | Retrieve company staff |
| POST | `/stations` | Create kitchen station |
| GET | `/stations` | Retrieve kitchen stations |
| GET | `/stations/:id` | Retrieve station by ID |
| PATCH | `/stations/:id` | Update station |
| DELETE | `/stations/:id` | Deactivate station |

Protected endpoints require:

`Authorization: Bearer <JWT_TOKEN>`

## ⚙️ Installation & Setup

### Prerequisites
- Node.js 22+
- PostgreSQL
- npm
- Git

### 1. Clone Repository

```bash
git clone https://github.com/Akshayaponnysamy/TableTurn.git
cd TableTurn/backend
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file inside the backend directory.

```env
PORT=5000
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/tableturn_dev"
JWT_SECRET="your_secure_jwt_secret"
```

Replace the database credentials with your local PostgreSQL configuration.

### 4. Run Database Migrations

```bash
npx prisma migrate deploy
```

For local development with new migrations:

```bash
npx prisma migrate dev
```

### 5. Generate Prisma Client

```bash
npx prisma generate
```

### 6. Seed Demo Data

```bash
npx prisma db seed
```

The seed script creates demo companies, outlets, a kitchen station, and an OWNER account.

**Demo credentials (local development only):**

- Email: `owner@tableturn.test`
- Password: `TableTurn@123`

Use only in a local development environment.

### 7. Start Development Server

```bash
npm run dev
```

Backend runs at:

`http://localhost:5000`

## 🧪 Build & Testing

Build the backend:

```bash
npm run build
```

Run automated tests:

```bash
npm test
```

Current verification includes:

- Cross-company outlet access protection.
- Unauthenticated request rejection.
- Staff role permission validation.

Latest recorded verification: TypeScript build successful and 3/3 automated tests passed.

## 📋 Development Roadmap

| Feature | Status |
|---|---|
| Multi-tenant database architecture | Completed |
| JWT authentication | Completed |
| Role-based permissions | Completed |
| Outlet APIs | Completed |
| Staff APIs | Completed |
| Kitchen station APIs | Implemented |
| Menu management and retrieval | Pending |
| Order creation | Pending |
| Server-side pricing calculation | Pending |
| Daily token generation | Pending |
| Kitchen Display System (KDS) | Pending |
| Real-time order updates | Planned |
| Stock and daily limits | Planned |

## 🔐 Security

- Passwords are stored as bcrypt hashes.
- JWT authentication protects private endpoints.
- Role-based permissions restrict operations.
- Company-level isolation prevents unauthorized cross-tenant access.
- Database relationships enforce company and outlet consistency.

##👨‍💻 Development Team

Project: TableTurn – Ordering and Kitchen Core

Client: Shree Annapoorna Foods Pvt. Ltd.

Mentor: Shaurya Pandey

Backend Development: Sahil Nerpagar & Sakshi Bhardwaj

Frontend Development: Akshaya Ponnysamy

Kitchen Management: Terlapu


## 📄 License

This project is developed as part of a collaborative internship project. All rights and usage are subject to the project team's and client's agreements.

Built with ❤️ by the TableTurn Development Team

LogicVeda Web Development Internship 


---

## Running the integrated app (frontend + backend)

The repository has two projects: `backend/` (API, Socket.IO, import worker) and `frontend/` (React).

### Local

```bash
cd backend
cp .env.example .env        # fill in DATABASE_URL, JWT_SECRET, REDIS_URL
npm install
npx prisma migrate deploy
npm run build
npm run seed                # prints the Company ID used to sign in
npm run dev

cd ../frontend
cp .env.example .env        # VITE_API_BASE_URL=http://localhost:5000
npm install
npm run dev
```

`npm test` in `backend/` writes to the database in `DATABASE_URL`. Use a throwaway test database, never staging or production.
The menu import test runs only when `REDIS_URL` is set.

### Deploy (Render)

Deploy the backend before the frontend.

| Service | Settings |
|---|---|
| PostgreSQL | Provides `DATABASE_URL` |
| Key Value (Redis) | Provides `REDIS_URL`; set the eviction policy to `noeviction` |
| Backend web service | Root directory `backend`, Docker. Variables: `DATABASE_URL`, `JWT_SECRET`, `REDIS_URL`, `FRONTEND_URL` |
| Frontend static site | Root directory `frontend`, build `npm ci && npm run build`, publish `dist`. Variable: `VITE_API_BASE_URL` |

The Docker image applies pending migrations when it starts. Without Docker, use build command
`npm ci && npm run build`, start command `npx prisma migrate deploy && npm start`.

To seed a production database, set `NODE_ENV=production` and a strong `SEED_OWNER_PASSWORD`.
The seed also creates demo companies and outlets.

### Menu CSV import

Menu Management → Import Menu (CSV), or `POST /api/v1/menu/import` with `{ "outletId", "csv" }`.

```csv
name,category,price,stock,daily_limit,station
Masala Dosa,Dosa,80,50,40,Main Kitchen
```

`name` and `price` are required. Existing prices and stock are never overwritten.

### Known limitations

- GST is calculated in the frontend from `menuData.ts`; the stored order total excludes GST.
- Pongal bookings are stored in the browser only.
- Daily token numbers are derived in the frontend.
