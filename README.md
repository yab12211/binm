"# bingo" 
"# bingo1" 
"# bingo1" 

## Admin dashboard

Set `ADMIN_USERS_JSON` to a JSON array of admin accounts before starting the server. Each account needs a unique username, password, and a `read-only` or `read-write` role:

```env
ADMIN_USERS_JSON='[{"username":"admin","password":"use-a-long-unique-secret","role":"read-write"},{"username":"auditor","password":"use-another-long-secret","role":"read-only"}]'
```

Open `/admin` to sign in. Read-only admins can review users, transactions, winner and round history, statistics, and live game status. Read-write admins can also adjust user balances, suspend or restore accounts, and approve or reject pending withdrawals. Keep credentials in deployment secrets and serve the dashboard over HTTPS.
