# Bingo and Aviator

Both games run from the Bingo server. Telegram shows separate **Bingo** and **Aviator** inline launch buttons. Aviator is available at `/crash/` and uses the existing Telegram session and account wallet.

## Run

Start the existing app from the `bing` directory with `npm start`. Set the existing `WEBAPP_URL` to the public HTTPS URL of the Bingo app, such as `https://example.com/`. The bot derives the Aviator URL by appending `crash/` to that path. The existing Telegram bot configuration and registered accounts are shared.

## Wallet behavior

- Two independent slots accept bets of 1 to 100 ETB each from the cash balance. Bonus balances are displayed for context and cannot fund Aviator bets.
- Placing a bet reserves its maximum possible profit from the shared house cash account. A 100 ETB bet requires 99,900 ETB of available house cash because the maximum multiplier is 1000x.
- Cashout, loss and cancellation settle through the server. The house receives the stake on a loss and funds winnings on a cashout.
- Auto bet repeats each slot while the page is open until stopped. Auto cashout is optional. Repeating stops on a connection failure or rejected bet.
- During a flight, players can reserve a bet for the next round or cancel that queued bet before the next round starts. Stopping auto bet leaves an already queued bet in place.
- The existing wallet page handles deposits and withdrawals. Aviator shows the same cash balance.

## Runtime and persistence

Use the existing MySQL database for persistent wallets. The app creates a `crash_wagers` table on startup. Pending wagers are refunded on an orderly shutdown and on the next startup after an interruption. The in-memory database remains suitable for local development only.

Run one server process for this implementation. The round clock and active rounds live in that process. Multiple instances would each run a separate clock and could refund each other's pending wagers during startup.

The crash result is committed before betting using a SHA-256 seed hash. The server reveals the seed after the crash. The fairness dialog verifies the commitment and the result. Flight timing and cashout amounts are determined by server time.

The flight display interpolates between confirmed server clock updates. It uses a live connection when available and falls back to polling. Network delay can make the display slightly behind the server.

## Admin dashboard

The Aviator tab shows the current flight, queued bets, recent flights and wallet activity. Administrators with write access can pause new bets and change the minimum and maximum stake. Existing bets can settle or be cancelled under the usual rules. Settings are saved with the application settings.

Recent flight summaries cover the last 50 completed rounds in the running process. Wallet activity is read from the transaction ledger.

The integrated game uses real wallet balances. It omits the standalone demo's streak payout bonus and simulated players. The feed contains actual wagers. Session statistics are local to the open page.
