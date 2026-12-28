"# bingo" 
"# bingo1" 

"# bingo1" 

See the [PDF user manual](./Bingo-75-User-Manual.pdf) for a visual, plain-
language deployment and operation guide, and [USER-MANUAL.md](./USER-MANUAL.md)
for the editable source version.

## Admin dashboard

Set `ADMIN_USERS_JSON` to a JSON array of admin accounts before starting the server. Each account needs a unique username, password, and a `read-only` or `read-write` role:

```env
ADMIN_USERS_JSON='[{"username":"admin","password":"use-a-long-unique-secret","role":"read-write"},{"username":"auditor","password":"use-another-long-secret","role":"read-only"}]'
```

Open `/admin` to sign in. Read-only admins can review users, transactions, winner and round history, statistics, and live game status. Read-write admins can also adjust user balances, suspend or restore accounts, and approve or reject pending withdrawals. Keep credentials in deployment secrets and serve the dashboard over HTTPS.

## Deposit validation

Set `DEPOSIT_ACCOUNT_NAME` and `DEPOSIT_ACCOUNT_NUMBER` to the account details expected by the transaction verification service. Set `DEPOSIT_VALIDATION_USERNAME` and `DEPOSIT_VALIDATION_SECRET` for HTTP Basic Authentication. `DEPOSIT_VALIDATION_API_URL` defaults to `https://ethiodv.com.et/verify.php`.

When a player enters a transaction number, the server sends it directly to the verification API and skips OCR. Otherwise, the server runs local English OCR on the uploaded receipt and sends the extracted transaction number. The API receives an HTTP Basic Auth JSON `POST` with `name`, `number`, and `transactionNumber`, and must return `{ "success": true, "amount": 125.50 }` or `{ "success": false, "reason": "..." }`. The positive ETB amount in a success response is authoritative and is credited to the player. Transaction numbers are not saved in application transaction records.

## Runtime settings

`MIN_DEPOSIT` and `MIN_WITHDRAW` set the minimum accepted amounts in ETB (both default to 1). `BOT_ENABLED=true` adds a bot player; `BOT_WIN_CHANCE_PERCENT` controls its chance to win (0–100, default 100). Read-write admins can change these along with the application name, game rules, reward amounts, public support/deposit instructions, and other non-secret runtime settings from the Settings section. Changes are saved in MySQL and survive restarts when using `DB_DRIVER=mysql`; the in-memory database mode does not persist data or settings between restarts. Game-rule changes apply to the next round; minimums and public instructions apply immediately.

The system uses separate house, bonus, referral, and bot accounts. `BONUS_ACCOUNT_BALANCE`, `REFERRAL_ACCOUNT_BALANCE`, and `BOT_ACCOUNT_BALANCE` seed those accounts on first MySQL initialization. Registration bonuses are deducted from the bonus account, successful referral rewards from the referral account, and bot entry fees from the bot account. House commission is added to the house account. Admin statistics show all four balances.

The admin Analytics page shows deposits, withdrawals, winner payouts, house commission, bonus/referral spending, bot entry fees/prizes, net profit, and profit/loss status. Read-write admins can attach account numbers to each system account and transfer funds between accounts. Account numbers are not unique, so the same number can be assigned to multiple account types.

Set `ACCOUNT_MODIFICATION_PASSWORD` in deployment secrets. Every account-number change, internal account transfer, and external-account deposit requires this special password in an admin popup. The password is never returned by the API.

When the bot wins, its prize is added to the persistent house bot balance, while the round's house cut remains in the regular house balance. Both balances are shown in the admin dashboard.

Database credentials, admin credentials, Telegram bot tokens, and deposit verification/account credentials remain deployment-only and are not exposed in the admin settings API.
See [Aviator integration](./AVIATOR.md) for the shared wallet, Telegram launch buttons, and runtime requirements.
See [Skyline Casino lobby](./LOBBY.md) for the lobby routes and configuration.

