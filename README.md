# WashGo Full-Stack Booking + Admin System

This version upgrades the original visual demo into a working Node.js full-stack application.

## Features

### Customer website
- Responsive desktop/tablet/mobile layout
- Quick booking form
- Vehicle selection
- Dynamic service list from backend
- Pickup & drop fee
- Customer contact details
- Date/time slot
- Payment method selection
- Stripe Checkout redirect when Online payment is selected and Stripe is configured
- Booking confirmation
- Unique booking ID
- Public tracking page
- Customer registration, sign-in, password reset and account menu
- My Bookings, cancellation and rebooking
- Saved vehicles and service addresses
- Live status polling every 15 seconds
- Booking event timeline
- Browser notification permission request
- Admin link

### Backend
- Express REST API
- Persistent JSON data store in `data/washgo.json`
- JWT admin authentication
- Password hashing with bcryptjs
- Booking creation
- Booking search/filter
- Booking status management
- Technician assignment
- Payment status management
- Booking deletion
- Technician CRUD
- Service CRUD / activate / hide
- Business settings
- Notification records
- Optional SMTP email notifications
- CSV booking export
- Health endpoint
- Customer profile/preferences and completed-booking ratings
- Authentication attempt rate limiting and 8-hour customer sessions

### Admin
Open `/admin.html`.

Default development login:
- Email: `admin@washgo.local`
- Password: `Admin@12345`

Change these through environment variables before production:
`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `JWT_SECRET`.

Admin capabilities:
- Dashboard statistics
- Recent bookings with customer, service, schedule, status, payment status and detail action
- Loading, empty and retry states for dashboard data
- Responsive mobile sidebar and mobile-friendly booking table/cards
- Search and filter bookings
- Assign technicians
- Change booking status
- Change payment status
- Add admin notes
- Delete bookings
- Manage technicians
- Manage services
- Notification center
- Business settings
- Export bookings to CSV

## Run locally

Install Node.js 18+.

```bash
npm install
npm start
```

Open:
- Customer: `http://localhost:3000/`
- Tracking: generated automatically after booking
- Admin: `http://localhost:3000/admin.html`

For development:
```bash
npm run dev
```

## Optional email notifications

Copy `.env.example` to `.env` and configure:

```text
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM=WashGo <no-reply@example.com>
```

The application still works without SMTP. Notifications are always stored in the application database; SMTP simply adds email delivery.

## Production notes

Before public deployment:
1. Set a strong random `JWT_SECRET`.
2. Change the default admin password.
3. Use HTTPS.
4. Put the Node app behind a reverse proxy such as Nginx.
5. Back up the `data/` directory.
6. For a multi-server production deployment, replace the JSON datastore with PostgreSQL/MySQL and move notifications to a queue.
7. Configure Stripe before accepting online payments. Without Stripe settings, Online payment returns a clear setup error and does not create a paid booking.

## API overview

Public:
- `GET /api/health`
- `GET /api/services`
- `GET /api/settings`
- `GET /api/service-area-check?location=...`
- `GET /api/availability?date=YYYY-MM-DD`
- `POST /api/auth/login`
- `POST /api/auth/register`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `POST /api/bookings`
- `POST /api/payments/create-checkout`
- `GET /api/bookings/public/:id?token=...`

Admin (Bearer JWT):
- `GET /api/admin/dashboard`
- `GET /api/admin/bookings`
- `PATCH /api/admin/bookings/:id`
- `DELETE /api/admin/bookings/:id`
- `GET/POST/PATCH /api/admin/technicians`
- `GET/POST/PATCH /api/admin/services`
- `GET /api/admin/notifications`
- `PATCH /api/admin/notifications/:id/read`
- `PATCH /api/admin/settings`
- `GET /api/admin/export/bookings`

Customer (Bearer JWT):
- `GET /api/auth/me`
- `PATCH /api/me/profile`
- `GET/PATCH /api/me/preferences`
- `GET /api/me/bookings`
- `PATCH /api/bookings/:id` (reschedule or `{ "action": "cancel" }`)
- `POST /api/bookings/:id/rate` (tracking-token authorised after completion)

## Customer account flow

Use **Sign In** on the customer site to register or log in. The customer token is saved in browser local storage as `washgo:customerToken`; it is sent only as a Bearer token to authenticated API endpoints. Logged-in bookings are linked to the customer user ID, and the account menu provides booking history, profile editing, saved vehicles and saved addresses.

Forgot-password requests always return the same confirmation message. When SMTP is configured, a one-time reset link is emailed and expires after 15 minutes.

## Manual test checklist

1. Register with a valid Indian mobile number and a password containing upper-case, lower-case, a number and at least 8 characters.
2. Sign out, sign in, and confirm the account menu displays the user name.
3. Use **Select Service** from a service card; confirm the booking wizard scrolls into view, selects the service, and updates price/add-ons.
4. Create a cash booking while signed in; confirm it is visible under **My Bookings** and has a tracking link.
5. Open Admin Dashboard; confirm stat cards, recent bookings, chart, loading/empty states, Quick Actions and View actions work.
6. Try cancelling a booking outside and inside the 12-hour cutoff to verify the policy response.
7. Mark a booking `completed` in Admin, open its tracking link, submit one rating, and verify a second submission is refused.
8. Select Online payment with Stripe configured and confirm redirect to Stripe Checkout; without Stripe, verify the clear configuration error.
9. Check mobile widths around 320px, 375px and 768px for navigation, admin sidebar, booking wizard and tables.
