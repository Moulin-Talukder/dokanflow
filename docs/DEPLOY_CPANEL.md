# Putting the DokanFlow demo online with cPanel

This guide takes you from nothing to a public demo at **https://dokanflow.web-moulin.com**. You need about two hours the first time. Do the steps in order: each one uses something from the step before.

**How to read it**

- 💻 means: type this on **your computer**, in the project folder (in WSL).
- 🌐 means: type this in **cPanel > Terminal**, on the server.
- `USERNAME` is your cPanel user name. You see it in the Terminal, before the `@`.

## What you are building

| Part              | Where it runs                                | Address                                |
| ----------------- | -------------------------------------------- | -------------------------------------- |
| Web app (Next.js) | cPanel Node.js app `dokanflow-web`           | `https://dokanflow.web-moulin.com`     |
| API (NestJS)      | cPanel Node.js app `dokanflow-api`           | `https://dokanflow-api.web-moulin.com` |
| Background jobs   | cPanel cron, with files from `dokanflow-api` | none                                   |
| Database          | Neon (free plan)                             | private                                |
| Redis             | Upstash (free plan)                          | private                                |

**Why the API has its own subdomain.** The alternative is to send API requests through the web app. Then every request passes through two Node.js programs, which costs memory you do not have, and the API no longer sees the visitor's address directly, which the login limits depend on. Both names are under `web-moulin.com`, so browsers still treat them as one site and the strict login cookie works.

**Nothing is built on the server.** It has too little memory. You build on your computer and upload two small files.

### Your files on the server

```
/home/USERNAME/
  dokanflow-web/            the web app (replaced by each update)
  dokanflow-api/            the API and the jobs (replaced by each update)
  dokanflow-data/           private: never inside a website folder
    server.env              settings and passwords
    storage/                invoice PDFs
    jobs.log                what the cron jobs did
  dokanflow.web-moulin.com/      website folders made by cPanel. Leave them alone.
  dokanflow-api.web-moulin.com/
```

## Before you start

On your computer, the project must work locally (see [DEVELOPMENT.md](DEVELOPMENT.md)):

```bash
# 💻
git switch main && git pull
pnpm install
```

---

## Step 1: Create the database and Redis

### 1a. Pick the region

Every click in the app makes several trips between the **server** and the database, so the database must be close to the server, not to you. Ask your hosting company where the server is, or look in cPanel under **Server Information**.

| Your server is in            | Neon region                  | Upstash region                    |
| ---------------------------- | ---------------------------- | --------------------------------- |
| Bangladesh, India, Singapore | AWS Asia Pacific (Singapore) | AWS, Singapore (`ap-southeast-1`) |
| Europe                       | AWS Europe (Frankfurt)       | AWS, Frankfurt (`eu-central-1`)   |
| USA                          | AWS US East (N. Virginia)    | AWS, N. Virginia (`us-east-1`)    |

Singapore is the Neon region nearest to Bangladesh. The region cannot be changed later.

### 1b. Neon (PostgreSQL)

1. Sign up at <https://neon.com> and choose **Create project**.
2. Name: `dokanflow`. Postgres version: **18**. Region: from the table above. Create it.
3. On the project's page choose **Connect**. Pick the role **neondb_owner** and turn **Connection pooling off**.
4. Show the password and copy the whole address. It looks like `postgresql://neondb_owner:…@ep-….ap-southeast-1.aws.neon.tech/neondb?sslmode=require&…`. You paste it in step 1d.
5. Open **Computes** (in the branch's page), edit the primary compute, and set both the minimum and the maximum size to **0.25 CU**. The free plan has 100 CU-hours a month; this makes them last 400 hours.

**Do not create roles in the Neon console.** Roles made there may ignore the rules that keep shops apart. A script makes the right ones in step 1e.

### 1c. Upstash (Redis)

1. Sign up at <https://upstash.com> and choose **Redis > Create database**.
2. Name: `dokanflow`. Type: Regional. Primary region: from the table above. Leave **Eviction off**. Plan: **Free**.
3. On the database's page, in the connection details, choose **TCP** (not REST), show the token, and copy the address. It looks like `rediss://default:…@….upstash.io:6379`. It must start with `rediss://`, with two s.

### 1d. Make your secrets

```bash
# 💻
pnpm cpanel:secrets
```

This creates the file `.env.cpanel` in the project folder, with strong random passwords in it. Open it and paste the two addresses:

```
NEON_ADMIN_URL=postgresql://neondb_owner:…
REDIS_URL=rediss://default:…
```

This file holds every password of the site. Git ignores it. Keep a copy in a password manager, and never send it to anyone.

### 1e. Create the database and its two users

```bash
# 💻
pnpm cpanel:db-setup
```

You should see a list of ✓ lines, ending with `can connect as app_user`. The script made:

- `dokanflow`, which owns the tables. Only your computer uses it, for migrations.
- `app_user`, which the site uses. It cannot change tables and cannot get around the rules that keep shops apart.

It also wrote `DATABASE_URL` and `MIGRATION_DATABASE_URL` into `.env.cpanel`. The site uses Neon's **pooled** address (`-pooler` in the name). Migrations use the **direct** one, because they need one unbroken connection.

---

## Step 2: Create the subdomains and SSL

In cPanel open **Domains > Create A New Domain**, and make these two. Untick "Share document root" so each gets its own folder.

| Domain                         | Document root (cPanel suggests it) |
| ------------------------------ | ---------------------------------- |
| `dokanflow.web-moulin.com`     | `dokanflow.web-moulin.com`         |
| `dokanflow-api.web-moulin.com` | `dokanflow-api.web-moulin.com`     |

If `web-moulin.com` uses DNS somewhere else (for example Cloudflare), also add an **A record** there for `dokanflow` and for `dokanflow-api`, pointing to the server's IP address (cPanel shows it under "Shared IP Address"). In Cloudflare choose **DNS only** (grey cloud): with the orange cloud, the API would see Cloudflare's address instead of the visitor's.

Then get the certificates:

1. Open **SSL/TLS Status**, tick both names, and choose **Run AutoSSL**. Wait until both show a green lock. New names can take up to an hour to be found.
2. Go back to **Domains** and turn on **Force HTTPS Redirect** for both.

Do this before step 3. Both addresses should now open over `https://` and show an empty folder or a default page.

---

## Step 3: Create the two Node.js apps

In cPanel open **Setup Node.js App > Create Application**. Make the first one with exactly these values:

| Field                    | Web app                                           |
| ------------------------ | ------------------------------------------------- |
| Node.js version          | `24.24.0` (24.15 or newer is required)            |
| Application mode         | `Production`                                      |
| Application root         | `dokanflow-web`                                   |
| Application URL          | `dokanflow.web-moulin.com` (leave the path empty) |
| Application startup file | `app.cjs`                                         |
| Passenger log file       | `/home/USERNAME/logs/dokanflow-web.log`           |

Choose **Create**. Then make the second one:

| Field                    | API                                                   |
| ------------------------ | ----------------------------------------------------- |
| Node.js version          | `24.24.0`                                             |
| Application mode         | `Production`                                          |
| Application root         | `dokanflow-api`                                       |
| Application URL          | `dokanflow-api.web-moulin.com` (leave the path empty) |
| Application startup file | `app.cjs`                                             |
| Passenger log file       | `/home/USERNAME/logs/dokanflow-api.log`               |

Three things to know:

- The apps do not work yet. Their files come in step 4.
- **Never press "Run NPM Install".** Everything is already in the upload, and the server does not have the memory for it.
- Passenger, the program that runs the apps, starts **one** process for each. It starts more only if someone raises its "concurrent requests" setting. Do not add lines starting with `Passenger` to `.htaccess`: on many servers one such line turns the whole site into an error page.

---

## Step 4: Build and upload

```bash
# 💻
pnpm cpanel:build
```

After a minute the folder `dist-cpanel` has three files to upload:

| File                   | What it is                            |
| ---------------------- | ------------------------------------- |
| `dokanflow-web.tar.gz` | the web app, about 6 MB               |
| `dokanflow-api.tar.gz` | the API and the jobs, about 5 MB      |
| `server.env`           | settings and passwords for the server |

The script checks that the two archives contain no passwords and nothing that only runs on your computer. To open the folder in Windows: `explorer.exe dist-cpanel`.

1. In cPanel open **File Manager**. In your home folder (`/home/USERNAME`) create the folder **dokanflow-data**.
2. Upload the two `.tar.gz` files into the **home folder**.
3. Upload `server.env` into **dokanflow-data**.
4. Unpack the archives in the Terminal:

```bash
# 🌐
cd ~
tar xzf dokanflow-web.tar.gz
tar xzf dokanflow-api.tar.gz
chmod 700 dokanflow-data && chmod 600 dokanflow-data/server.env
ls dokanflow-web dokanflow-api
```

Both folders should now contain `app.cjs` and `bundle`.

---

## Step 5: Set the environment variables

### In cPanel

Open **Setup Node.js App**, choose the pencil next to an app, and under **Environment variables** choose **Add variable**. Do this for **both** apps, then press **Save**:

| Name           | Value                      | Why                                            |
| -------------- | -------------------------- | ---------------------------------------------- |
| `NODE_OPTIONS` | `--max-old-space-size=256` | Stops one app from using up the account's 1 GB |

That is the only variable to type. `NODE_ENV=production` comes from "Application mode".

### In `server.env`

All other settings are in `dokanflow-data/server.env`, which you uploaded in step 4. They are there and not in cPanel for three reasons: the cron jobs need them too and do not get cPanel's variables, the web server passes cPanel's variables around in places where they could end up in a log, and one file leaves less room for typing mistakes.

| Name                                      | Value                                  | Meaning                                                                  |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| `DATABASE_URL`                            | made by `cpanel:db-setup`              | 🔑 Neon, pooled, as `app_user`                                           |
| `REDIS_URL`                               | from Upstash                           | 🔑 starts with `rediss://`                                               |
| `JWT_ACCESS_SECRET`                       | made by `cpanel:secrets`               | 🔑 signs logins. Changing it only makes open pages log in again          |
| `WEB_PUBLIC_URL`                          | `https://dokanflow.web-moulin.com`     | links in emails                                                          |
| `API_PUBLIC_URL`                          | `https://dokanflow-api.web-moulin.com` | the API's own address                                                    |
| `API_CORS_ORIGINS`                        | `https://dokanflow.web-moulin.com`     | the only site that may use the API from a browser. No slash at the end   |
| `TRUSTED_PROXY_HOPS`                      | `1`                                    | how to find the visitor's real address. See "Client addresses" in step 9 |
| `PASSWORD_HASH_CONCURRENCY`               | `1`                                    | one password check at a time (each needs 19 MB)                          |
| `PASSWORD_HASH_QUEUE`                     | `16`                                   | how many more may wait                                                   |
| `DATABASE_POOL_MAX`, `WORKER_CONCURRENCY` | `5`, `2`                               | keep memory low                                                          |
| `RUN_ONCE_MAX_SECONDS`                    | `240`                                  | a job run stops taking work after this long                              |
| `PAYMENT_PROVIDER`                        | `disabled`                             | online payments are off; cash, card, wallet and due still work           |
| `EMAIL_ENABLED`                           | `false`                                | no email is sent. See "Turning email on later"                           |
| `DEMO_ENABLED`, `DEMO_RESET_HOURS`        | `true`, `6`                            | the demo shop goes back to its first state every 6 hours                 |
| `LOG_LEVEL`                               | `warn`                                 | `info` also logs every request                                           |

🔑 marks a secret.

**To change a setting:** change it in `.env.cpanel` on your computer, run `pnpm cpanel:build`, upload the new `server.env`, and restart the API. If you edit the file on the server instead, the next update overwrites your change.

If you would rather type everything into cPanel, you can: a variable set there wins over the same one in the file. The cron jobs still need the file.

---

## Step 6: Create the tables and the demo shop

Both commands run on **your computer** and work on the Neon database over the internet.

```bash
# 💻  creates the tables, about a minute
pnpm cpanel:migrate

# 💻  creates the demo shop: 30 days of sales, 10 to 20 minutes
pnpm cpanel:seed
```

The seed makes every sale through the real code, one by one, which is why it takes so long over the internet. It shows its progress. If it stops halfway (your connection dropped), run it again. If it then says that the demo account "is not a finished demo account", see step 9.

Now start the site. In **Setup Node.js App** press **Restart** on both apps, then open <https://dokanflow.web-moulin.com>. The first page can take a few seconds.

---

## Step 7: Set up the cron jobs

The jobs make invoice PDFs and daily reports, reset the demo shop, and delete old login records. First find the path of your Node.js:

```bash
# 🌐
ls ~/nodevenv/dokanflow-api/24/bin/node
cd ~/dokanflow-api && ~/nodevenv/dokanflow-api/24/bin/node --max-old-space-size=192 run-jobs.cjs
```

The second command does one run by hand and should print a line ending in `exit code 0`. From cron, the same line goes to `~/dokanflow-data/jobs.log`.

In cPanel open **Cron Jobs** and add these two. Replace `USERNAME` (three times in each).

**1. The regular run, every 30 minutes.** Minute: `0,30`. Hour, Day, Month, Weekday: `*`. Command:

```
cd /home/USERNAME/dokanflow-api && /home/USERNAME/nodevenv/dokanflow-api/24/bin/node --max-old-space-size=192 run-jobs.cjs >> /home/USERNAME/dokanflow-data/jobs.log 2>&1
```

**2. The quick look, every 5 minutes in between.** Minute: `5,10,15,20,25,35,40,45,50,55`. Hour, Day, Month, Weekday: `*`. Command:

```
cd /home/USERNAME/dokanflow-api && /home/USERNAME/nodevenv/dokanflow-api/24/bin/node --max-old-space-size=192 run-jobs.cjs --if-queued >> /home/USERNAME/dokanflow-data/jobs.log 2>&1
```

The quick look asks Redis one question: is anyone waiting for a PDF? If not, it stops after half a second without waking the database. So a PDF takes at most about 5 minutes. Visitors can print an invoice from the page at any time.

### Why not more often?

| Free plan limit                   | What the cron jobs use                                             | Left for visitors             |
| --------------------------------- | ------------------------------------------------------------------ | ----------------------------- |
| Upstash: 500,000 commands a month | at most about 260,000                                              | about 240,000                 |
| Neon: 100 CU-hours a month        | about 32 (each regular run keeps the database awake for 5 minutes) | about 68, or 270 hours of use |

A regular run every 15 minutes would use 64 of Neon's 100 hours, and every 5 minutes would use them all. When they run out, the site stops working until the next month.

---

## Step 8: Check, read the logs, update

### Check the live site

```bash
# 💻
pnpm cpanel:check
```

It tests the site from the outside like a visitor: https, security headers, health, login, the demo login, a sale at the POS, its invoice, and whether the login limits can be tricked. Every line should start with ✓. It makes one test sale in the demo shop and voids it.

To check the cron jobs too, let it wait for a PDF: `pnpm cpanel:check --wait-pdf=7`

Then try it yourself, also on your phone with Wi-Fi off: open the site, choose **Try the demo**, sell something, and print the invoice.

### Read the logs

```bash
# 🌐
tail -50 ~/logs/dokanflow-api.log     # the API
tail -50 ~/logs/dokanflow-web.log     # the web app
tail -50 ~/dokanflow-data/jobs.log    # the cron jobs
```

| In the log                                    | Meaning                                                         |
| --------------------------------------------- | --------------------------------------------------------------- |
| `DokanFlow API started … memory limit 256 MB` | a normal start                                                  |
| `Invalid environment configuration`           | the next lines name the wrong setting in `server.env`           |
| `"event":"login_failed"`                      | someone typed a wrong password. Many from one `ip` is an attack |
| `"event":"rate_limited"`                      | the limits stopped someone                                      |
| `"event":"refresh_token_reused"`              | an old login was used again; that login was ended for safety    |
| `regular run, exit code 0`                    | the cron job ran well                                           |

### Update the site

```bash
# 💻
git switch main && git pull && pnpm install
pnpm cpanel:migrate      # does nothing when there are no new migrations
pnpm cpanel:build
```

Keep the two old `.tar.gz` files on your computer until the new version works. Upload the two new ones to the home folder (and `server.env` to `dokanflow-data`, if settings changed), then:

```bash
# 🌐
cd ~
rm -rf dokanflow-web/bundle dokanflow-api/bundle
tar xzf dokanflow-web.tar.gz && tar xzf dokanflow-api.tar.gz
mkdir -p dokanflow-web/tmp dokanflow-api/tmp
touch dokanflow-web/tmp/restart.txt dokanflow-api/tmp/restart.txt
```

The last line restarts both apps within about 10 seconds. You can also press **Restart** in cPanel. Finish with `pnpm cpanel:check`.

**To go back,** upload the two old archives and run the same commands.

---

## Step 9: When something goes wrong

Always look at the log first: most problems are named there.

| What you see                                           | What to do                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "We're sorry, but something went wrong", or status 500 | The app could not start. Read its log. `settings file is missing` means `server.env` is not in `~/dokanflow-data`. `Cannot find module` means the archive was not unpacked completely: do the update commands again                                                                                                       |
| The folder's file list, or "It works!"                 | The Node.js app is not connected to the subdomain. Check "Application URL" in step 3                                                                                                                                                                                                                                      |
| Status 503                                             | Too many requests are waiting, or the API cannot reach Neon or Redis. The log says `Health check failed: database` or `redis`                                                                                                                                                                                             |
| Login says it cannot reach the server                  | Open `https://dokanflow-api.web-moulin.com/api/health/live`. If it shows `{"status":"ok"}`, then `API_CORS_ORIGINS` is wrong: it must be exactly the web address                                                                                                                                                          |
| `bypasses Row Level Security` in the log               | `DATABASE_URL` uses a role from the Neon console. Run `pnpm cpanel:db-setup` and upload the new `server.env`                                                                                                                                                                                                              |
| The first page after a quiet time is slow              | Normal. Neon sleeps after 5 minutes and wakes in about a second                                                                                                                                                                                                                                                           |
| Everything is slow, every time                         | The database is far from the server. See step 1a. Moving means a new Neon project in another region and steps 1b, 1d to 1e, 4 and 6 again                                                                                                                                                                                 |
| Database errors near the end of a month                | Look at **Usage** in Neon. If the CU-hours are used up, the database stays off until the next month. Run the regular cron job once an hour instead                                                                                                                                                                        |
| PDFs stay on "being prepared"                          | Look at `jobs.log`. No new lines every half hour means cron does not run: check the two commands for typing mistakes                                                                                                                                                                                                      |
| The seed says "not a finished demo account"            | It stopped while creating the accounts. Press **Stop App** for the API. In Neon's SQL Editor choose the database `neondb` and run `GRANT app_user TO CURRENT_USER;` and then `DROP DATABASE dokanflow WITH (FORCE);`. Then run `pnpm cpanel:db-setup` and repeat step 6. **This deletes everything DokanFlow has stored** |
| A password was seen by someone                         | Empty `JWT_ACCESS_SECRET` and `DB_APP_PASSWORD` in `.env.cpanel` (for Redis, reset the token in Upstash), then run `cpanel:secrets`, `cpanel:db-setup` and `cpanel:build`, upload `server.env`, and restart the API                                                                                                       |

### Memory limits

Your account has 1 GB for everything, including other websites in it. DokanFlow was measured on a copy of this setup with 1 GB:

| Part                  | Usual memory  | Limit you set |
| --------------------- | ------------- | ------------- |
| Web app               | 130 MB        | 256 MB        |
| API                   | 170 to 270 MB | 256 MB        |
| Cron job, for seconds | 200 MB        | 192 MB        |

The limit covers only the part of memory where Node keeps long-lived data. On top of it come Node itself and a short-lived area that Node sizes from the server's memory, up to 192 MB more on a large server; it fills only under heavy load. On the copy of this setup, everything together came to about 600 MB at the busiest moment.

You are over the limit when apps restart by themselves, when the Terminal says `Killed` or `Cannot allocate memory`, or when cPanel's **Resource Usage** shows physical memory faults. Then, in this order:

1. See what uses the memory: 🌐 `ps -u $USER -o pid,rss,args --sort=-rss | head` (the second column is in KB).
2. There should be one line for the web app (`next-server`) and one for the API (`Passenger NodeApp`). If there are more, press **Stop App** and then **Start App** for each.
3. Check that both apps have `NODE_OPTIONS` (step 5). Without it the app's log says `no memory limit was given`. In `jobs.log` that line means the cron command lacks `--max-old-space-size=192` (step 7).
4. Stop Node.js apps in the account that you do not need.
5. `JavaScript heap out of memory` in a log means the opposite: the limit you set is too low for that app. Raise it in steps of 64.

Never run `npm install`, `pnpm` or a build on the server.

### Client addresses

The API limits how often one address may try to log in. `pnpm cpanel:check` tests that nobody can get around this with made-up headers. This was tested with Apache and Passenger. Your host may use **LiteSpeed** instead (the check's first lines work either way, but 🌐 `curl -sI https://dokanflow.web-moulin.com | grep -i server` tells you), and that could behave differently. If the last check fails:

1. Set `TRUSTED_PROXY_HOPS=0` as in step 5. This is safe, but all visitors then share one limit, so many people logging in at the same time could lock each other out for a while.
2. Ask your host: "Does the web server append the visitor's IP address to `X-Forwarded-For` for Node.js apps, or does it pass on what the visitor sent?"

If the log says `Client IPs are not visible`, the number is too low.

### Turning email on later

Keep email off until DokanFlow checks that people own the address they register with. Otherwise anyone could make the site send daily reports to a stranger. The demo shop never gets email, even when it is on.

When the time comes: create a mailbox such as `no-reply@web-moulin.com` in cPanel's **Email Accounts**, choose **Connect Devices** to see its server name and port, fill in the `SMTP_*` and `EMAIL_FROM` lines in `.env.cpanel`, set `EMAIL_ENABLED=true`, and upload the new `server.env`. In **Email Deliverability**, SPF and DKIM should be valid, or the mail ends up in spam.

## What has not been tested

The bundles, the startup files, the cron commands and the live check were tested on a copy of this setup: AlmaLinux 8 with Apache, Passenger 6 and Node.js 24.24.0, 1 GB of memory, PostgreSQL 18 behind PgBouncer with Neon's role rules, and Redis over TLS. They have not run on the real cPanel account, Neon or Upstash. Names of buttons in cPanel, Neon and Upstash may differ a little from this guide.
