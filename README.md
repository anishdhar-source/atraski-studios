# Atraski Studios website

The Atraski Studios site: a full-video showreel home page, the studio sets, a production booking builder, and a studio partner form. Bookings and partner applications are saved to MongoDB, and WhatsApp stays available as a backup on both forms.

## How it works

- `public/` holds the site (one `index.html`, plus `img/` and `vid/`).
- `server.js` is a small Express server. It serves the site and exposes:
  - `POST /api/bookings`: saves a production booking and returns a reference such as `AS-261212-7C91`
  - `POST /api/partners`: saves a studio partner application (`SP-...`)
  - `GET /api/health`: shows whether the database is reachable
  - `GET /api/admin/bookings` and `GET /api/admin/partners`: the latest 200 submissions, with header `Authorization: Bearer <ADMIN_TOKEN>`
- `/bookings` is a private page that lists bookings and partner applications. It asks for the `ADMIN_TOKEN`.
- New bookings and partner applications are emailed to `ALERT_TO` once `SMTP_PASS` is set. Failed alerts are retried every 10 minutes for 7 days. `/api/health` shows `alerts` as `on`, `off`, `checking` or `error`.
- Data goes into the `bookings` and `partners` collections of the `atraski` database.

## Run it locally

```bash
npm install
cp .env.example .env   # then put your MongoDB Atlas connection string in .env
npm start              # http://localhost:3000
```

`npm test` runs an end-to-end check against a temporary in-memory database. It needs no Atlas account.

## 1. MongoDB Atlas (free tier is enough to start)

1. Create a free M0 cluster at cloud.mongodb.com (choose the Mumbai region).
2. **Database Access**: add a database user with a strong password and the "Read and write to any database" role.
3. **Network Access**: add your Hostinger server's IP address. If you are not sure of it yet, add `0.0.0.0/0` for now and narrow it later.
4. **Connect > Drivers**: copy the `mongodb+srv://...` connection string. That is your `MONGODB_URI`.

## 2. Hostinger (Node.js Web App, from GitHub)

Node.js apps need a Hostinger **Business** or **Cloud** web hosting plan, or a VPS. A Premium/Single shared plan only serves static files and cannot run the booking server.

1. hPanel > **Websites** > **Add website** > **Node.js Apps** > **Import Git repository**, then connect GitHub and choose this repository and the `main` branch.
2. Build settings: Node version 22, install command `npm install`, start command `npm start`, entry file `server.js`.
3. **Environment variables**: add `MONGODB_URI`, `MONGODB_DB=atraski` and `ADMIN_TOKEN` (any random string of 32+ characters). Do not set `PORT`; Hostinger supplies it.
4. Deploy, then open `https://your-domain/api/health`. It should show `"ok":true,"db":"up"`.
5. Connect your domain and turn on SSL in hPanel.

Every push to `main` redeploys the site.

### On a Hostinger VPS instead

```bash
git clone <repo-url> atraski-studios && cd atraski-studios
npm install --omit=dev
cp .env.example .env && nano .env      # fill in MONGODB_URI and ADMIN_TOKEN
npm install -g pm2 && pm2 start server.js --name atraski && pm2 save
```

Then put Nginx in front on port 80/443 and point it to `localhost:3000`.

## Before going public

- Set the studio WhatsApp number: `const WA=''` in `public/index.html`. The WhatsApp button stays hidden until it is set.
- The contact email is `const MAIL` in `public/index.html` (also in the page text and footer).
- Productions marked `brief:1` in `TYPES` (Ad Film, Festive Campaign) are sent by email and show no price; the rest can be booked on the page.
- Replace the sample rates in the booking builder with the real rate card.
- Confirm each client is happy for their footage to appear on the site.
