# Skyline House lobby

The server serves the lobby at `/` and `/index.html`. The existing Bingo and Aviator pages remain at `/bingo/` and `/crash/`. The Telegram bot sends a Lobby button alongside the two game buttons.

Start the existing app from `bing` with `npm start`. Set `WEBAPP_URL` to the public HTTPS root of the app and use the existing Telegram bot configuration. Registered players open the lobby from the bot. The lobby shares the existing session and cash wallet.

## Content and settings

- Bingo and Aviator are available. The other illustrated cards are placeholders and open a coming soon message.
- Categories and recently opened games are saved on the device. Recent games are scoped to the account.
- Big wins show real Aviator cashouts of at least 10x from the current server process. This list resets when the server restarts.
- Set `LOBBY_TERMS_URL` and `LOBBY_RESPONSIBLE_URL` to HTTPS pages to link your operator’s terms and responsible gaming resources. Support uses the existing support contact setting.
- The lobby uses Telegram theme colors when available and includes a reduced animation setting.
- Deposit and withdrawal open inside the lobby. The wallet overview shows recent requests.
- Deposits use Bingo's payment instructions and receipt or transaction-number validation through `/api/deposit`. Validated deposits credit the shared wallet. Withdrawals use `/api/withdraw` with the Telebirr phone number and account holder name, entering the existing review workflow.

The original SVG illustrations are committed in `public/lobby/art`. Run `node scripts/buildLobbyArt.js` from `bing` to regenerate the game card illustrations. The featured artwork is `public/lobby/art/featured.svg`.
