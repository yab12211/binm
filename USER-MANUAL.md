# Bingo 75 Operator, Player, and Deployment Manual

This manual explains how to deploy, configure, operate, and play the Bingo 75
system. It describes the behavior implemented in this software; hosting,
Telegram, payment-provider, and legal requirements can change independently.

The interface screenshots in this manual use sample data from a local preview.
Player screens are captured at 390 × 844; administrator screens are captured
at 1440 × 1000. The player app supports dark mode. The administrator dashboard
has no in-app theme switch, so its dark screenshots use the browser's automatic
dark rendering; its normal appearance may be light.

> **Important - money games and bots:** This software supports paid entries,
> prize payouts, deposit verification, withdrawals, and configurable bots.
> Before taking real-money entries, obtain qualified local legal advice and
> confirm licensing, age restrictions, consumer disclosures, tax, privacy,
> payment-provider, and responsible-play requirements. The application does
> not provide age verification, KYC, gambling-law checks, or an independent
> fairness certification. Clearly disclose any bot participation and bot-win
> configuration to players. Do not present bots as independent human players.

## 1. What the system includes

- A responsive player web app designed to launch as a Telegram Mini App.
- A Telegram bot for registration, game launch, deposits, withdrawals,
  transaction history, referrals, support, and game instructions.
- A live 75-ball Bingo game with server-side card claims, drawing, and
  validation.
- A separate administrator dashboard at `/admin`.
- Optional MySQL persistence for users, wallet ledger, rounds, settings, ads,
  bots, and administrator accounts.
- Deposit validation through a configured external verification API. Receipt
  OCR can extract a transaction number locally when the player does not enter
  one.
- Manually reviewed Telebirr withdrawal requests.

The Node.js process serves HTTP and WebSocket traffic on the same port. Game
state is managed by this application process; the database stores persistent
records, but is not a shared real-time game coordinator for multiple server
instances. Run one application instance unless the code is extended for
distributed coordination.

![System overview showing players, Telegram, the app server, MySQL, payment verification, and the administrator.](docs/manual-images/system-overview.svg)

## 1A. Plain-English setup for a non-technical owner

You do not need to understand the source code to operate the game, but the
first installation needs a hosting provider or technician to connect the
website, database, Telegram bot, and payment verifier. Use this checklist to
prepare the information they will ask for.

### Collect these items first

- **A website address**, such as `game.example.com`, purchased from a domain
  registrar.
- **A hosting plan** that supports Node.js 22+, MySQL, HTTPS, WebSockets, and
  an always-running application. Ask the host to confirm all five before
  paying.
- **A Telegram bot token and username**, created in Telegram with BotFather.
- **A deposit verifier account**: the API address, username, and secret from
  the payment verification provider.
- **Your official deposit account details** and the payment instructions you
  want players to see.
- **A dedicated administrator username and password**, plus a separate
  account-modification password.
- **An operator-controlled Telebirr account** and a staff procedure for
  sending and recording withdrawals. The software does not send withdrawals
  automatically.
- **A support contact** and the rules, minimums, fees, and prize split you will
  publish to players.

Do not send secret values in a public chat or ordinary email. Ask your hosting
provider for its secure "environment variables" or "secrets" screen.

### Ask the hosting provider to do this

You can give the provider this short brief:

> Please deploy this Node.js application using Node.js 22 or newer and MySQL.
> It needs a persistent process, WebSocket proxy support, outbound HTTPS
> access, and a public HTTPS domain. Configure the environment variables from
> `.env.example`, keep the database private, set up automatic restart and
> encrypted backups, and configure an authenticated health probe that confirms
> `/health` returns `dbDriver: mysql`.

The provider should upload the purchased project, install its dependencies,
run `npm test`, configure the environment values, and start the application
with `npm start`. If the provider cannot support MySQL and WebSockets, choose
a different plan. Do not use the in-memory database for paying players.

### What to do in the hosting control panel

1. Add your domain to the host and wait for its HTTPS certificate to show as
   active.
2. Create a MySQL database and a private database user. Give the app access to
   its own database only.
3. Add the environment values from the deployment section using the host's
   secrets panel. Do not paste the example placeholder text as a real value.
4. Set `WEBAPP_URL` to your public HTTPS address, for example
   `https://game.example.com`.
5. In BotFather, configure the domain for Telegram Web Apps as required by
   Telegram, then send `/start` to your bot and test its Play button.
6. Ask the provider to configure a private health probe. It must sign in
   through `/api/admin/login`, then call `/health` with the returned admin
   bearer token, renewing it before its 12-hour expiry. The response should
   show `"ok": true` and `"dbDriver": "mysql"`; do not publish the health
   response or admin credentials publicly.
7. Open `https://your-domain/admin`, sign in with the super-admin account, and
   confirm the dashboard loads.
8. Use the Settings tab to enter your app name, support text, game rules,
   deposit instructions, and minimum amounts.
9. Keep paid play closed until a complete test has verified a card selection,
   entry charge/refund, winning pattern, winner payout, and withdrawal review.
   Use a provider's sandbox where available; do not make test payments into a
   real customer's wallet.
10. Make an encrypted backup and confirm you know who will restore it before
    inviting players.

The host may use different button names. Ask them to show you where to restart
the app, view its logs, manage secrets, and download/restore database backups.

### Simple view of a round

![Round flow from choosing a card to selection countdown, live drawing, winner validation, and the next round.](docs/manual-images/round-flow.svg)

### Simple view of deposits and withdrawals

![Wallet flow showing provider-verified deposits and operator-reviewed withdrawals.](docs/manual-images/wallet-flow.svg)

## 2. First deployment checklist

Complete these steps before inviting players:

1. Choose a domain and configure HTTPS.
2. Provide a MySQL database for production. The default in-memory database is
   for development only and loses records when the process restarts.
3. Configure `DB_DRIVER=mysql` and database credentials.
4. Create a Telegram bot, set its public username, and configure its token.
5. Set `WEBAPP_URL` to the public HTTPS address of this app and register the
   domain with Telegram using the applicable BotFather Web App/domain settings.
6. Configure a bootstrap super administrator and a strong
   `ACCOUNT_MODIFICATION_PASSWORD`.
7. Configure the deposit account and verification provider before accepting
   deposits.
8. Review all game settings, including the built-in system bot. In the example
   environment file, `BOT_ENABLED=true` and `BOT_WIN_CHANCE_PERCENT=100`.
   Do not launch paid play with undisclosed bot behavior.
9. Run the tests and verify registration, deposits, withdrawals, and a complete
   test round using non-production/test balances.
10. Back up the database and establish an operator procedure for reconciling
    wallet balances and paying approved withdrawals.

## 3. Deploying the application

### Requirements

- Node.js 22 or newer (the package declares `>=22`).
- npm.
- MySQL for a persistent production deployment.
- A public hostname with a valid HTTPS certificate for Telegram Mini App use.
- Outbound HTTPS access to Telegram and the deposit verification service.
- A reverse proxy or hosting platform that supports WebSockets.

The repository includes no Docker/Compose deployment, frontend build, or
separate migration command. MySQL tables are initialized by the application
when it starts. Keep a database backup before updating the software.

### Install and test

On the server, unpack or clone the purchased source into a dedicated directory,
then run:

```sh
npm ci
npm test
```

`npm start` runs `node server.js`. The default listening port is `3000`; set
`PORT` if the hosting environment assigns another port.

### Create a MySQL database

Create a database and a dedicated application user. Example SQL (replace the
password with a unique secret):

```sql
CREATE DATABASE bingo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'bingo_app'@'localhost' IDENTIFIED BY 'REPLACE_WITH_A_LONG_SECRET';
GRANT ALL PRIVILEGES ON bingo.* TO 'bingo_app'@'localhost';
```

The application creates and updates its tables during startup, so the database
user needs privileges on that database to create and alter tables and indexes.
Do not expose MySQL to the public internet; restrict it to the application host
or a private network.

### Configure environment variables

Copy `.env.example` to `.env` on the server and set values for the deployment.
The application loads `.env` when Node.js supports `process.loadEnvFile`
(Node.js 22+). Never put real secrets in source control, support tickets, or
public screenshots. The repository's `.gitignore` excludes `.env`.

At minimum, configure:

```env
PORT=3000
NODE_ENV=production
DB_DRIVER=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=bingo_app
DB_PASSWORD=REPLACE_WITH_A_LONG_DATABASE_SECRET
DB_NAME=bingo

APP_NAME=Bingo 75
TELEGRAM_BOT_TOKEN=REPLACE_WITH_BOTFATHER_TOKEN
TELEGRAM_BOT_USERNAME=your_bot_username
WEBAPP_URL=https://bingo.example.com

ADMIN_USERS_JSON='[{"username":"owner","password":"REPLACE_WITH_A_LONG_UNIQUE_SECRET","role":"super-admin"}]'
ACCOUNT_MODIFICATION_PASSWORD=REPLACE_WITH_ANOTHER_LONG_SECRET

DEPOSIT_ACCOUNT_NAME=YOUR_REGISTERED_ACCOUNT_NAME
DEPOSIT_ACCOUNT_NUMBER=YOUR_RECEIVING_ACCOUNT
DEPOSIT_VALIDATION_API_URL=https://ethiodv.com.et/verify.php
DEPOSIT_VALIDATION_USERNAME=YOUR_VALIDATOR_USERNAME
DEPOSIT_VALIDATION_SECRET=YOUR_VALIDATOR_SECRET
```

Use your actual provider's endpoint and credentials. Do not copy the example
payment details as operational values.

The full environment template also includes:

| Variable | Purpose | Example default |
|---|---|---:|
| `ENTRY_FEE` | Entry cost for one player's card in a round | 10 ETB |
| `HOUSE_CUT_PERCENT` | Percentage of the round pot retained as house commission | 10% |
| `CARD_COUNT` | Number of public cards available | 100 |
| `MIN_PLAYERS` | Minimum participating cards needed to start | 2 |
| `WAITING_SECONDS` | Selection countdown once the minimum is reached | 60 |
| `CALL_OUT_SECONDS` | Delay between balls | 3 |
| `WINNER_SCREEN_SECONDS` | Finished-round display/reset period | 10 |
| `INITIAL_BALANCE` | Starting cash balance for a new player | 0 ETB |
| `REGISTER_BONUS` | Welcome bonus, funded from the bonus account | 100 ETB |
| `REFERRAL_BONUS` | Referrer reward after a qualifying first deposit | 10 ETB |
| `MIN_DEPOSIT` / `MIN_WITHDRAW` | Minimum wallet amounts | 1 ETB |
| `BOT_ENABLED` | Enables the built-in system bot | true |
| `BOT_WIN_CHANCE_PERCENT` | Per-round configured system-bot win chance | 100% |
| `BONUS_ACCOUNT_BALANCE` | Initial bonus pool when MySQL is first initialized | 100000 ETB |
| `REFERRAL_ACCOUNT_BALANCE` | Initial referral pool when MySQL is first initialized | 100000 ETB |
| `BOT_ACCOUNT_BALANCE` | Initial bot pool when MySQL is first initialized | 100000 ETB |
| `SUPPORT_CONTACT` | Public contact text shown in the Telegram bot | `Contact @support for help.` |
| `DEPOSIT_INSTRUCTIONS` | Player-facing payment instructions | Empty |
| `BOT_API_SECRET` | Optional shared secret for the Telegram registration API | Empty |
| `DB_SSL` | Enables the MySQL TLS option in the database connector | false |

`DATABASE_URL` may be used instead of separate host/user/password/database
fields. `DB_DRIVER=mysql` explicitly selects MySQL. Without MySQL settings (or
with `DB_DRIVER=memory`), the app uses memory storage. Do not use memory mode
for real player balances.

The initial system-account balances are seed values, not recurring credits.
The database's current balances are authoritative after initialization.

If `DB_SSL=true`, the current MySQL connector enables TLS but does not verify
the database server certificate. Prefer a private database network; for a
database reached over an untrusted network, update the connector configuration
to verify the provider's certificate before deployment.

### Configure HTTPS and WebSockets

Use a reverse proxy or hosting provider to terminate TLS and forward requests
to the Node.js port. A minimal Nginx location needs HTTP/1.1 and WebSocket
upgrade forwarding, for example:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Configure the `server` block with your domain and valid certificate paths using
your hosting provider's instructions. Restrict the firewall so the Node.js and
MySQL ports are not directly reachable from the public internet; expose HTTPS
through the proxy. The Telegram Web App URL must use HTTPS.

Run the app under a supervisor such as systemd or your hosting provider's
process manager, with automatic restart on failure. For example, a systemd
service should set the app's working directory, use the installed Node.js
binary to run `server.js`, load the protected environment file, and restart on
failure. Adapt file paths and the service account to your host. Avoid running
the application as root.

### Verify the installation

- Call `https://your-domain/health` using an admin bearer token from
  `/api/admin/login`; it should return JSON with `"ok": true` and
  `"dbDriver": "mysql"`.
- `https://your-domain/` should load the player app.
- `https://your-domain/admin` should load administrator sign-in.
- Use the Telegram bot's Play button to launch the Mini App.
- Confirm HTTPS and WebSocket connectivity in the browser developer console.
- Check server logs for database startup errors, Telegram bot errors, and
  payment-provider validation errors.

## 4. Administrator access and roles

Open `/admin` and sign in with an administrator provisioned at deployment or
created by a super administrator.

| Role | Typical capabilities |
|---|---|
| `read-only` | Review dashboard, users, transactions, analytics, winners, rounds, bots, ads, settings, and live game. Cannot perform write actions. |
| `read-write` | Read-only capabilities plus routine operations such as settings changes, user adjustments/suspension, withdrawal decisions, bot and ad management, and account operations. Sensitive account operations require the separate account-modification password. |
| `super-admin` | Read-write capabilities plus administrator management, system integrations, special system controls, and whole-system reset. |

Administrator sessions expire after 12 hours. Sign out on shared devices.
Limit super-admin accounts and never share login credentials.

`ADMIN_USERS_JSON` accepts a JSON array with a unique `username`, `password`,
and role (`read-only`, `read-write`, or `super-admin`). Alternatively,
`SUPER_ADMIN_USERNAME` and `SUPER_ADMIN_PASSWORD` can provision a super-admin.
After the first successful startup, MySQL stores administrator accounts.
Remove bootstrap credentials from deployment configuration once a secure
database-backed administrator account has been established, following your
organization's change procedure.

## 5. Player guide

### Register and open the game

1. Open the operator's Telegram bot and send `/start`.
2. Tap **Register** and share your own Telegram phone contact when prompted.
3. The app creates a player account and may issue a welcome bonus if the bonus
   account has sufficient funds and the configured registration bonus is
   greater than zero.
4. Tap **Play**, then **Play Bingo** to open the HTTPS Mini App.

If the bot says the game is unavailable, check the bot token, bot username,
`WEBAPP_URL`, HTTPS certificate, and Telegram domain/Web App settings.

### Choose a card and play

1. In **Cards**, choose an available numbered Bingo card.
2. The configured entry fee is charged when the first card is selected for
   that round. Each player holds one card; switching cards during selection
   does not charge another entry fee. Releasing a card during selection refunds
   the entry fee.
3. Once the minimum number of participants has selected cards, the selection
   countdown starts. When it ends, the round begins if the minimum is still
   met.
4. During a live round, match called numbers to your card. The center square is
   free. Marking is supported in the player app; the server validates every
   Bingo claim against the actual drawn numbers.
5. A winning pattern is one complete row, column, diagonal, or four corners.
   Tap **BINGO! CLAIM WIN** as soon as a valid pattern is complete. A false
   claim is rejected; the server, not the player's device, decides the result.
6. At round end, participants see the winner and winning-card pattern. Close
   the result popup manually, or let the configured winner-screen timer expire.
7. After a round ends, return to **Cards** to choose for the next round.

#### Mobile app screens

![Player Cards screen on a 390 × 844 mobile viewport in dark mode.](docs/manual-images/player-cards.png)

![Active Bingo game screen on a 390 × 844 mobile viewport in dark mode.](docs/manual-images/player-game.png)

![Player wallet, deposit form, and withdrawal details on a 390 × 844 mobile viewport in dark mode.](docs/manual-images/player-wallet.png)

![Examples of winning Bingo patterns: four corners, horizontal and vertical lines, and both diagonals.](public/winning-pattern.jpg)

The pot is calculated from participating entries. Hidden house bots do not
count toward the minimum or contribute an entry to the prize pot. Visible bots
and the built-in system bot can take part as configured; review the bot section
below before enabling them in a paid game.

During a live round, a player without a card for that round is a spectator.
Spectators can see the shared board and historical wait estimate, but they do
not receive a card for the active round. They may choose a card for the next
round where the app allows it. Players holding a card are taken to the Game
view when a round starts; spectators remain on Cards unless they open Game
themselves.

### Wallet, deposits, withdrawals, and referrals

- **Cash** is withdrawable, subject to the configured minimum and manual
  approval. **Bonus** funds are promotional and cannot be withdrawn as cash.
- Entry fees may be covered by bonus funds first, then cash for the remainder.
- To deposit, follow the operator's published instructions and submit either a
  transaction number or a receipt screenshot. A screenshot is optional when a
  transaction number is supplied. Screenshot uploads are limited to 5 MB.
- Submitting a deposit starts validation and opens a message with an **OK**
  button. Validation usually takes 1 to 15 minutes; if the balance has not
  updated yet, return to the Wallet and check again.
- The deposit verification service's positive verified amount is what gets
  credited; the amount typed into the form is not authoritative. If OCR cannot
  read the transaction number, try again with the number entered manually.
- A withdrawal request removes the amount from available cash and enters the
  admin queue as **PENDING**. The operator sends funds outside the app and then
  approves the request, or rejects it to refund the player.
- A referral reward is funded by the referral account and is awarded to the
  referrer when an invited player makes a qualifying first deposit. A referral
  link is available from the Telegram bot's Referral menu.
- The wallet shows the 10 most recent transactions.

Players should contact the operator through the configured support contact if
a transaction is delayed or a withdrawal destination was entered incorrectly.

## 6. Administrator dashboard guide

### Overview and Live game

- **Overview** shows registered users, rounds, transactions, payouts, system
  account balances, deposits, withdrawals, and current round state.
- **Live game** shows the current phase, participants, claimed cards, drawn
  balls, prize estimate, and recent activity. It is a monitoring view, not a
  control panel for manually declaring a winner.

![Administrator overview on a 1440 × 1000 desktop viewport.](docs/manual-images/admin-overview.png)

Game phases:

- **WAITING**: collecting enough eligible participants.
- **SELECTING**: the card-selection countdown is running.
- **PLAYING**: balls are drawn and valid Bingo claims can be submitted.
- **FINISHED**: winner/no-winner result is displayed before the next round.

### Settings

The **Settings** tab contains the main game, economy, and public-facing
configuration. Validate these values with the local operating model before
launching:

- Entry fee and house cut.
- Card count and minimum participants.
- Selection, draw, and winner-screen timers.
- Minimum deposit and withdrawal amounts.
- Registration and referral bonuses.
- Application name, support contact, Telegram username, Mini App URL,
  deposit-validation URL, and deposit instructions.
- Built-in system bot switch and configured win percentage.

Values are range-checked. Card count and minimum players are whole numbers;
minimum players cannot exceed card count. Changes to the core game rules are
queued for the next round when a round is already underway. Minimum amounts
and public instructions apply immediately. The dashboard reports when game
changes are waiting.

![Administrator runtime settings on a 1440 × 1000 desktop viewport.](docs/manual-images/admin-settings.png)

### Users

Search by username, phone number, or Telegram ID. User details show account
balances and recent transactions. A writable administrator can make a cash or
bonus adjustment with a reason, suspend/restore an account, or delete an
account. Keep adjustment reasons specific and reconcile them with the operator
ledger. Deleting a user is destructive and removes their runtime game card.

### Transactions and withdrawal queue

Transaction history can be filtered by type and shows up to 200 latest records.
Use the withdrawal queue to review pending requests:

1. Verify the player's identity and Telebirr phone number using the operator's
   approved procedure.
2. Check available operator funds and any supporting records.
3. Send the actual payout through the external payment channel.
4. Only after confirming the payment, approve the request so the record changes
   to approved and the player is notified.
5. If not paying, reject it with a clear reason; the system returns the
   reserved amount to the player's cash balance.

The application does not send money to Telebirr itself. Approval is an
administrative record/notification, not a payment instruction to a payment
processor. Reconcile approval with the external transfer before finalizing it.

![Administrator transaction history and withdrawal queue on a 1440 × 1000 desktop viewport.](docs/manual-images/admin-transactions.png)

### Analytics and system accounts

Analytics separates the House, Bonus, Referral, and Bot accounts. It reports
deposit/withdrawal totals, human winner payouts, house commission, promo
spending, bot entry fees/prizes, external account deposits, and a net figure.

Read the displayed net figure as a limited application metric, not audited
profit: the current calculation subtracts registration and referral bonuses
from recorded house commission. It does not account for every hosting,
payment, advertising, tax, financing, or other operating expense. Reconcile
against bank/Telebirr statements and your accounting system.

Read-write administrators may attach account numbers, transfer between system
accounts, or record deposits from external accounts. Each of these actions
requires `ACCOUNT_MODIFICATION_PASSWORD`. An external-account deposit records
the funding in the app; the operator must verify the real external transfer.

The initial bonus/referral/bot pool balances are configurable at first
initialization. Monitor pool balances: registration bonuses, referral rewards,
and bot entries are not unlimited.

### Bots: understand before enabling

The system has multiple bot mechanisms:

1. **Built-in system bot**: controlled by `BOT_ENABLED` and
   `BOT_WIN_CHANCE_PERCENT`. It uses the shared bot account to pay an entry
   fee. A successful configured win roll uses a real card line arranged no
   earlier than the ninth drawn ball. A 100% configured chance schedules a
   system-bot win if it can enter and is not beaten by another valid winner
   first; this is not ordinary random human play.
2. **Visible managed bots**: created in the Bots tab, pay entry from their own
   managed balances, count toward the minimum, and contribute to the prize
   calculation.
3. **Hidden house bots**: use house-controlled cards outside the public card
   pool and do not pay an entry fee, count toward the minimum, or increase the
   prize pot. Their implementation is specifically not equivalent to a
   regular paying participant.

The example `.env` enables the built-in bot and sets its chance to 100%.
Review that configuration before any public launch. If bots are used, disclose
their presence and behavior in plain language and follow local rules. A
commercial operator should prioritize player trust and independently verified
fairness over short-term participation or revenue.

### Ads

Create a banner or popup with a title, message, optional image, action URL, and
start/end times. Ads are shown while enabled and within their schedule. A
player tap follows the configured web or Telegram destination. Use URLs you
control or have permission to promote. Ad delivery is not equivalent to a
click/impression analytics or billing system; arrange sponsor measurement and
payment separately.

### Administrators and System controls

- Only a super-admin can manage admin accounts and open System controls.
- Add the minimum number of admins needed, grant the least privilege required,
  and remove access promptly when an operator leaves.
- System controls configure the Telegram bot token and deposit account/
  validator credentials. Secret values are not returned in full by the API.
  Protect the super-admin account and database accordingly.
- **Reset whole system** is destructive. It resets users, transactions,
  rounds, bots, balances, runtime settings, and integrations while preserving
  admin accounts. Use only after a verified backup and explicit owner approval.

## 7. Business scenarios and revenue planning

The following are **illustrations, not earnings promises, forecasts, or
investment advice**. They assume every listed card is a paid entry, one winner
receives the remainder, and the configured commission is collected as coded.
They exclude unlisted costs and player demand is not guaranteed. Use lawful
marketing and transparent rules.

### Scenario A: small community pilot

Assume 10 paid participants per round, a 10 ETB entry fee, and a 10% house
cut:

- Total entry pot: `10 x 10 ETB = 100 ETB`
- Example house commission: `100 x 10% = 10 ETB`
- Example winner share: `90 ETB`
- At 12 completed rounds, gross recorded house commission would be `120 ETB`
  before costs, promotions, payment expenses, and taxes.

This scenario is useful for checking the operational workflow, support load,
deposit validation, and withdrawals at a modest scale. It is not a guaranteed
number of players or rounds.

### Scenario B: scheduled sponsored event

Assume 30 paid entries at 20 ETB per card and a 10% house cut:

- Total entry pot: `30 x 20 ETB = 600 ETB`
- Example house commission: `60 ETB`
- Example winner share: `540 ETB`

An organizer might separately negotiate a fixed sponsorship for a scheduled
event and link a sponsor's landing page from an ad. Sponsorship revenue is
outside the application ledger and is not included in the house-commission
calculation. Clearly publish the sponsor terms and prize details.

### Scenario C: referral cohort with a promotion budget

Assume the operator sets the referral bonus to 10 ETB, sets the registration
bonus to zero, and 100 referred players each complete eight paid entries of
20 ETB. At a 10% house cut:

- Example house commission: `100 x 8 x 20 ETB x 10% = 1,600 ETB`
- Referral rewards, if all 100 qualify: `100 x 10 ETB = 1,000 ETB`
- Remainder before all other expenses: `600 ETB`

That remainder is not net profit. It assumes every player deposits, returns,
and completes eight paid entries; actual behavior may be lower. Include payment
fees, support, advertising, hosting, withdrawals, taxes, and any other
promotion in a proper break-even model. Fund the referral account before
promising rewards.

### A simple planning formula

For an illustrative round:

```text
gross entry pot = paid entries x entry fee
house commission = gross entry pot x house-cut percentage
winner share = gross entry pot - house commission
```

For a broader operating period:

```text
estimated contribution =
  house commissions
  + separately collected sponsorship revenue
  - welcome/referral promotions
  - payment and withdrawal costs
  - advertising and support costs
  - hosting, tax, and other operating costs
```

Do not count deposits themselves as revenue: player deposits are wallet
liabilities until spent or otherwise lawfully accounted for. A winner payout
must remain fully funded. Keep operator funds available for withdrawals and
prizes, and do not use promotional balances as a substitute for cash reserves.

## 8. Routine operations and maintenance

### Daily operations

- Check the authenticated `/health` probe, server logs, and the admin Overview.
- Review pending withdrawals and reconcile every approval against an external
  payment receipt.
- Check deposit-provider availability and investigate failed validations.
- Monitor House, Bonus, Referral, and Bot pool balances.
- Review suspended-user reports, round history, and unusual adjustments.
- Ensure the game is not operating with unreviewed settings or undisclosed
  bot behavior.

### Backups and upgrades

- Schedule encrypted MySQL backups and test restoration to a separate database.
- Store backups separately from the application server and restrict access.
- Back up before upgrades, system resets, or database maintenance.
- Deploy updates during a quiet period. Run `npm ci` and `npm test`, then
  restart the supervised Node.js service and verify the authenticated
  `/health` probe, `/admin`, the Telegram bot, and WebSocket play.
- Keep Node.js, npm dependencies, MySQL, Linux packages, and TLS certificates
  updated. Review release notes and perform a test round after upgrades.
- The built-in system reset is not a backup or migration tool.

### Security basics

- Keep `.env`, database credentials, admin passwords, the Telegram token,
  validation API credentials, and account-modification password private.
- Protect and limit access to server logs. External deposit-validation request
  logs include the submitted transaction number and payment-account details;
  transaction numbers are not included in the wallet ledger, but may therefore
  still exist in operational logs.
- Use long unique secrets and a dedicated restricted operating-system account.
- Serve the app and admin dashboard only over HTTPS.
- Restrict database and application ports with a firewall.
- Do not give write or super-admin access to support staff who only need to
  review accounts.
- Change compromised credentials immediately and review administrator and
  external account records.
- Never ask players to send passwords, full card details, or private
  authentication codes to support.

## 9. Troubleshooting

| Symptom | Checks |
|---|---|
| Authenticated `/health` says `memory` | Set `DB_DRIVER=mysql`, verify database variables, restart, and confirm the database user can connect/create tables. |
| Admin sign-in fails | Check that an admin was provisioned, the exact username/password, and server logs for invalid `ADMIN_USERS_JSON`. |
| Telegram Play says unavailable | Check `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, public HTTPS `WEBAPP_URL`, BotFather domain/Web App configuration, and outbound access to Telegram. |
| Mini App opens but authentication fails | Check the bot token matches the Mini App bot and that the Telegram account registered through the bot. |
| WebSocket disconnects or game state freezes | Ensure the proxy forwards WebSocket upgrades and that only one game server process is active. |
| Deposit is rejected | Confirm the receiving account details, provider URL, Basic Auth credentials, transaction number, and provider response. If OCR fails, enter the transaction number manually. |
| Player says deposit amount is wrong | Compare the provider's verified amount with the app ledger; provider-returned amount is authoritative. |
| Withdrawal request is missing or remains pending | Check the transaction/withdrawal queue filters and the user's cash balance. A request requires an admin review and external payment. |
| Settings do not take effect immediately | Core game changes may be queued until the next round. Check the Settings message and current phase. |
| Welcome/referral bonus not issued | Check the configured amount and remaining Bonus/Referral account balance, referral attribution, and whether the invitee completed a qualifying first deposit. |
| Bot does not join | Check whether it is enabled, whether the relevant system or managed bot balance covers the entry fee, and whether a card is available. |

## 10. Operator launch checklist

- [ ] Production MySQL is selected and an authenticated `/health` probe confirms it.
- [ ] HTTPS works, WebSocket upgrade works, and port 3000 is not publicly exposed.
- [ ] Telegram Mini App URL and bot credentials are correct.
- [ ] Super-admin and read-only/read-write accounts follow least privilege.
- [ ] `ACCOUNT_MODIFICATION_PASSWORD` is set and stored securely.
- [ ] Deposit validation has been tested with the real provider's approved test
      process; successful responses return a valid positive amount.
- [ ] Deposit and withdrawal instructions display the correct destination and
      support contact.
- [ ] External payout and transaction reconciliation procedures are staffed.
- [ ] Game rules, bonuses, round times, and prize formula are published.
- [ ] Any bot behavior is either disabled or clearly and accurately disclosed.
- [ ] Legal, age, privacy, responsible-play, tax, and payment requirements are
      confirmed for the operator's jurisdiction.
- [ ] Encrypted database backups, restore tests, logs, and incident contacts are
      in place.
