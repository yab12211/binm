const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { WebSocketServer, WebSocket } = require('ws');
const { createDatabaseFromEnv } = require('./src/createDb');
const { validateDeposit } = require('./src/depositValidator');
const { GameManager } = require('./src/gameManager');
const { TelegramBingoBot, verifyTelegramWebAppInitData } = require('./src/telegramBot');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

function readNumberEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

function createBingoServer(options = {}) {
  const port = options.port ?? readNumberEnv('PORT', 3000);
  const db = options.db || createDatabaseFromEnv({
    initialBalance: options.initialBalance ?? readNumberEnv('INITIAL_BALANCE', 0),
    registerBonus: options.registerBonus ?? readNumberEnv('REGISTER_BONUS', 100),
    referralBonus: options.referralBonus ?? readNumberEnv('REFERRAL_BONUS', 10)
  });

  const houseFeeRate =
    options.houseFeeRate ??
    (process.env.HOUSE_CUT_PERCENT !== undefined && process.env.HOUSE_CUT_PERCENT !== ''
      ? readNumberEnv('HOUSE_CUT_PERCENT', 10) / 100
      : readNumberEnv('HOUSE_FEE_RATE', 0.10));

  const selectionDurationMs =
    options.selectionDurationMs ??
    (process.env.WAITING_SECONDS !== undefined && process.env.WAITING_SECONDS !== ''
      ? readNumberEnv('WAITING_SECONDS', 60) * 1000
      : readNumberEnv('SELECTION_MS', 60_000));

  const drawIntervalMs =
    options.drawIntervalMs ??
    (process.env.CALL_OUT_SECONDS !== undefined && process.env.CALL_OUT_SECONDS !== ''
      ? readNumberEnv('CALL_OUT_SECONDS', 3) * 1000
      : readNumberEnv('DRAW_INTERVAL_MS', 3_000));

  const resetDelayMs =
    options.resetDelayMs ??
    (process.env.WINNER_SCREEN_SECONDS !== undefined && process.env.WINNER_SCREEN_SECONDS !== ''
      ? readNumberEnv('WINNER_SCREEN_SECONDS', 10) * 1000
      : readNumberEnv('RESET_DELAY_MS', 10_000));

  const game = new GameManager({
    db,
    cardCount: options.cardCount ?? readNumberEnv('CARD_COUNT', 100),
    minPlayers: options.minPlayers ?? readNumberEnv('MIN_PLAYERS', 2),
    entryFee: options.entryFee ?? readNumberEnv('ENTRY_FEE', 10),
    houseFeeRate,
    selectionDurationMs,
    drawIntervalMs,
    resetDelayMs
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
  app.get('/admin/login', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
  app.use(express.static(path.join(__dirname, 'public')));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
  });

  const adminSecret = options.adminSecret ?? (process.env.ADMIN_SECRET || '');
  const configuredAdmins = options.adminUsers ?? process.env.ADMIN_USERS_JSON ?? '';
  let adminUsers;
  try {
    adminUsers = Array.isArray(configuredAdmins)
      ? configuredAdmins
      : configuredAdmins ? JSON.parse(configuredAdmins) : [];
  } catch {
    throw new Error('ADMIN_USERS_JSON must be a valid JSON array.');
  }
  if (!Array.isArray(adminUsers)) {
    throw new Error('ADMIN_USERS_JSON must be a JSON array.');
  }
  const adminUsernames = new Set();
  for (const admin of adminUsers) {
    if (!admin || typeof admin.username !== 'string' || !admin.username.trim() ||
        typeof admin.password !== 'string' || !admin.password ||
        !['read-only', 'read-write'].includes(admin.role)) {
      throw new Error('Each admin must have a username, password, and read-only or read-write role.');
    }
    admin.username = admin.username.trim();
    const usernameKey = admin.username.toLowerCase();
    if (adminUsernames.has(usernameKey)) {
      throw new Error('Admin usernames must be unique.');
    }
    adminUsernames.add(usernameKey);
  }
  const adminSessions = new Map();
  const adminSessionDurationMs = 12 * 60 * 60 * 1000;
  const botToken = options.telegramBotToken ?? (process.env.TELEGRAM_BOT_TOKEN || '');
  const botApiSecret = options.botApiSecret ?? (process.env.BOT_API_SECRET || '');

  const telegramBot = new TelegramBingoBot({
    token: botToken,
    webAppUrl: options.webAppUrl ?? (process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || ''),
    supportContact: options.supportContact ?? (process.env.SUPPORT_CONTACT || 'Contact @support for help.'),
    depositInstructions: options.depositInstructions ?? (process.env.DEPOSIT_INSTRUCTIONS || ''),
    db,
    onBalanceUpdated: () => broadcastState('BALANCE_UPDATED')
  });

  function extractToken(req) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      return auth.slice(7).trim();
    }
    return null;
  }

  function requireAdmin(req, res, next) {
    const token = extractToken(req);
    const session = token ? adminSessions.get(token) : null;
    if (session && session.expiresAt > Date.now()) {
      req.admin = session.admin;
      return next();
    }
    if (session) adminSessions.delete(token);

    // Keep existing installations and API clients working until admin accounts are configured.
    const provided = req.headers['x-admin-secret'] || req.query.secret || '';
    if (adminUsers.length === 0 && adminSecret && provided === adminSecret) {
      req.admin = { username: 'legacy', role: 'read-write' };
      return next();
    }
    return res.status(401).json({ ok: false, reason: 'Admin authentication required.' });
  }

  function requireAdminWrite(req, res, next) {
    return requireAdmin(req, res, () => {
      if (req.admin.role !== 'read-write') {
        return res.status(403).json({ ok: false, reason: 'Read-write admin access is required.' });
      }
      return next();
    });
  }

  function safeStringEqual(left, right) {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  app.post('/api/admin/login', (req, res) => {
    if (adminUsers.length === 0) {
      return res.status(503).json({ ok: false, reason: 'Admin accounts are not configured.' });
    }
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const admin = adminUsers.find((candidate) =>
      safeStringEqual(candidate.username.toLowerCase(), username.toLowerCase()) &&
      safeStringEqual(candidate.password, password)
    );
    if (!admin) {
      return res.status(401).json({ ok: false, reason: 'Invalid username or password.' });
    }
    for (const [sessionToken, session] of adminSessions) {
      if (session.expiresAt <= Date.now()) adminSessions.delete(sessionToken);
    }
    const token = crypto.randomBytes(32).toString('hex');
    adminSessions.set(token, {
      admin: { username: admin.username, role: admin.role },
      expiresAt: Date.now() + adminSessionDurationMs
    });
    return res.json({
      ok: true,
      token,
      admin: { username: admin.username, role: admin.role },
      expiresAt: Date.now() + adminSessionDurationMs
    });
  });

  app.get('/api/admin/me', requireAdmin, (req, res) => {
    return res.json({ ok: true, admin: req.admin });
  });

  app.post('/api/admin/logout', requireAdmin, (req, res) => {
    const token = extractToken(req);
    if (token) adminSessions.delete(token);
    return res.json({ ok: true });
  });

  app.get('/api/admin/stats', requireAdmin, async (_req, res) => {
    return res.json({ ok: true, stats: await db.getAdminStats() });
  });

  app.get('/api/admin/game', requireAdmin, (_req, res) => {
    return res.json({ ok: true, state: game.getPublicStateForPlayer(null, { includeCards: false }) });
  });

  app.get('/api/admin/users', requireAdmin, async (req, res) => {
    const search = String(req.query.search || '').slice(0, 100);
    const users = await db.listAdminUsers(search, 100);
    return res.json({ ok: true, users });
  });

  app.get('/api/admin/users/:id', requireAdmin, async (req, res) => {
    const user = await db.getAdminUser(req.params.id);
    if (!user) return res.status(404).json({ ok: false, reason: 'User not found.' });
    const transactions = await db.getUserTransactions(user.id, 100);
    return res.json({ ok: true, user, transactions });
  });

  app.post('/api/admin/users/:id/balances', requireAdminWrite, async (req, res) => {
    const result = await db.adjustUserBalances(req.params.id, {
      cashDelta: req.body?.cashDelta,
      bonusDelta: req.body?.bonusDelta,
      reason: req.body?.reason
    });
    if (!result.ok) return res.status(400).json(result);
    broadcastState('BALANCE_UPDATED');
    return res.json(result);
  });

  app.post('/api/admin/users/:id/suspension', requireAdminWrite, async (req, res) => {
    if (typeof req.body?.suspended !== 'boolean') {
      return res.status(400).json({ ok: false, reason: 'suspended must be a boolean.' });
    }
    const result = await db.setUserSuspended(req.params.id, req.body.suspended);
    if (!result.ok) return res.status(404).json(result);
    if (result.user.suspended) {
      for (const client of wss.clients) {
        if (client.playerId === result.user.id) {
          client.playerId = null;
          sendJson(client, { type: 'AUTH_REQUIRED', message: 'This account has been suspended.' });
          await game.disconnectPlayer(result.user.id);
        }
      }
    }
    broadcastState('PLAYER_STATUS_UPDATED');
    return res.json(result);
  });

  app.get('/api/admin/transactions', requireAdmin, async (req, res) => {
    const type = String(req.query.type || 'ALL').toUpperCase();
    const transactions = await db.listAdminTransactions({ type, limit: 200 });
    return res.json({ ok: true, transactions });
  });

  app.get('/api/admin/winners', requireAdmin, async (_req, res) => {
    return res.json({ ok: true, winners: await db.listAdminWinners(100) });
  });

  app.get('/api/admin/rounds', requireAdmin, async (_req, res) => {
    return res.json({ ok: true, rounds: await db.listAdminRounds(100) });
  });

  app.get('/api/admin/withdrawals', requireAdmin, async (req, res) => {
    const status = String(req.query.status || 'PENDING').toUpperCase();
    const withdrawals = await db.listWithdrawals(status);
    return res.json({
      ok: true,
      houseBalance: db.houseBalance,
      withdrawals
    });
  });

  app.post('/api/admin/withdrawals/:id/approve', requireAdminWrite, async (req, res) => {
    const result = await db.approveWithdrawal(req.params.id);
    if (!result.ok) {
      return res.status(400).json(result);
    }
    const tx = result.transaction;
    if (tx.telegramId) {
      await telegramBot.notifyUser(
        tx.telegramId,
        `✅ <b>Withdrawal Approved!</b>\nAmount: <b>${tx.amountAbs.toFixed(2)} ETB</b>\nAccount: <b>${tx.accountNumber || ''}</b> (${tx.accountName || ''})\nFunds have been sent!`
      );
    }
    return res.json(result);
  });

  app.post('/api/admin/withdrawals/:id/reject', requireAdminWrite, async (req, res) => {
    const reason = String(req.body?.reason || 'Rejected by admin');
    const result = await db.rejectWithdrawal(req.params.id, reason);
    if (!result.ok) {
      return res.status(400).json(result);
    }
    broadcastState('BALANCE_UPDATED');
    const tx = result.transaction;
    if (tx.telegramId) {
      await telegramBot.notifyUser(
        tx.telegramId,
        `❌ <b>Withdrawal Rejected & Refunded</b>\nAmount: <b>${tx.amountAbs.toFixed(2)} ETB</b> returned to your Cash balance.\nReason: ${reason}`
      );
    }
    return res.json(result);
  });

  app.get('/api/me', async (req, res) => {
    const user = await db.getUserByToken(extractToken(req));
    if (!user) {
      return res.status(401).json({ ok: false, reason: 'Unauthorized' });
    }
    return res.json({ ok: true, user: db.sanitizeUser(user) });
  });

  app.post('/api/register/telegram', async (req, res) => {
    try {
      if (botApiSecret && req.headers['x-bot-secret'] !== botApiSecret) {
        return res.status(401).json({ ok: false, reason: 'Unauthorized bot request.' });
      }
      const { telegramId, phoneNumber, username, referralCode } = req.body || {};
      const result = await db.registerFromTelegram({ telegramId, phoneNumber, username, referralCode });
      if (!result.ok) {
        return res.status(400).json(result);
      }
      return res.status(result.alreadyRegistered ? 200 : 201).json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, reason: err.message });
    }
  });

  app.get('/api/referral', async (req, res) => {
    const user = await db.getUserByToken(extractToken(req));
    if (!user) return res.status(401).json({ ok: false, reason: 'Unauthorized' });
    const info = await db.getReferralInfo(user.id);
    if (!info) return res.status(404).json({ ok: false, reason: 'User not found.' });
    const referralUrl = telegramBot.botUsername
      ? `https://t.me/${telegramBot.botUsername}?start=${encodeURIComponent(info.referralCode)}`
      : null;
    return res.json({ ok: true, ...info, referralUrl });
  });



  app.post('/api/auth/telegram-webapp', async (req, res) => {
    try {
      const { initData } = req.body || {};

      console.log('--- TELEGRAM AUTH DEBUG ---');
      console.log('InitData received:', !!initData);
      console.log('Bot token configured:', !!botToken);

      const verified = verifyTelegramWebAppInitData(
        initData,
        botToken
      );

      console.log('Signature valid:', verified.ok);

      if (!verified.ok) {
        console.log('Verification failure:', verified.reason);
        return res.status(401).json(verified);
      }

      const telegramId = String(verified.tgUser.id);

      console.log('Verified Telegram ID:', telegramId);

      const user = await db.getUserByTelegramId(telegramId);

      console.log('Database user found:', !!user);

      if (!user) {
        return res.status(404).json({
          ok: false,
          reason: 'Telegram identity verified, but no registered account was found.'
        });
      }
      if (user.suspended) {
        return res.status(403).json({ ok: false, reason: 'This account has been suspended.' });
      }

      const token = await db.issueToken(user.id);

      console.log('Session token created:', !!token);
      console.log('--- END TELEGRAM AUTH DEBUG ---');

      return res.json({
        ok: true,
        token,
        user: db.sanitizeUser(user)
      });

    } catch (err) {
      console.error('AUTH ERROR:', err);

      return res.status(500).json({
        ok: false,
        reason: 'Internal authentication error.'
      });
    }
  });



  app.post('/api/deposit', upload.single('screenshot'), async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) {
        return res.status(401).json({ ok: false, reason: 'Unauthorized' });
      }
      const amount = Number(req.body?.amount);
      const transactionId = req.body?.transactionId ? String(req.body.transactionId).trim() : null;
      const screenshot = req.file
        ? {
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
            buffer: req.file.buffer
          }
        : req.body?.screenshot || null;

      if (!screenshot) {
        return res.status(400).json({ ok: false, reason: 'Receipt screenshot is required.' });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ ok: false, reason: 'Valid positive deposit amount is required.' });
      }

      const validation = await validateDeposit({
        screenshot,
        transactionId,
        amount,
        userId: user.id
      });
      if (!validation || !validation.valid) {
        return res.status(400).json({
          ok: false,
          reason: validation?.reason || 'Deposit validation failed.'
        });
      }

      const screenshotRef = req.file
        ? `upload:${req.file.originalname} (${req.file.size}b)`
        : String(screenshot).slice(0, 250);

      const result = await db.deposit(user.id, amount, { transactionId, screenshotRef });
      if (result.ok && result.referralReward?.referrerTelegramId) {
        await telegramBot.notifyUser(
          result.referralReward.referrerTelegramId,
          `🎉 Your referral made their first deposit. ${result.referralReward.amount.toFixed(2)} ETB has been added to your bonus balance.`
        );
      }
      if (!result.ok) {
        return res.status(400).json(result);
      }
      broadcastState('BALANCE_UPDATED');
      const updated = db.getUserById(user.id);
      return res.json({
        ok: true,
        transaction: result.transaction,
        balance: result.balance,
        bonusBalance: result.bonusBalance,
        totalBalance: result.totalBalance,
        referralReward: result.referralReward ? { amount: result.referralReward.amount } : null,
        user: db.sanitizeUser(updated || user)
      });
    } catch (err) {
      return res.status(500).json({ ok: false, reason: err.message });
    }
  });

  app.post('/api/withdraw', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) {
        return res.status(401).json({ ok: false, reason: 'Unauthorized' });
      }
      const { amount, accountNumber, accountName } = req.body || {};
      if (!accountNumber || String(accountNumber).trim().length < 3) {
        return res.status(400).json({ ok: false, reason: 'Valid account number is required.' });
      }
      if (!accountName || String(accountName).trim().length < 2) {
        return res.status(400).json({ ok: false, reason: 'Account holder name is required.' });
      }
      const result = await db.withdraw(user.id, amount, { accountNumber, accountName });
      if (!result.ok) {
        return res.status(400).json(result);
      }
      broadcastState('BALANCE_UPDATED');
      const updated = db.getUserById(user.id);
      return res.json({
        ok: true,
        transaction: result.transaction,
        balance: result.balance,
        bonusBalance: result.bonusBalance,
        totalBalance: result.totalBalance,
        user: db.sanitizeUser(updated || user)
      });
    } catch (err) {
      return res.status(500).json({ ok: false, reason: err.message });
    }
  });

  app.get('/api/transactions', async (req, res) => {
    const user = await db.getUserByToken(extractToken(req));
    if (!user) {
      return res.status(401).json({ ok: false, reason: 'Unauthorized' });
    }
    const transactions = await db.getUserTransactions(user.id, 20);
    return res.json({ ok: true, transactions });
  });

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      dbDriver: db.pool ? 'mysql' : 'memory',
      roundNumber: game.roundNumber,
      phase: game.phase,
      players: game.players.size,
      claimedCards: game.cardClaims.size,
      minPlayers: game.minPlayers,
      entryFee: game.entryFee,
      houseBalance: db.houseBalance,
      registeredUsers: db.userCache ? db.userCache.size : db.usersById.size
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(game.getPublicStateForPlayer(null, { includeCards: true }));
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastState(eventType, detail = null) {
    const includeCards = eventType === 'NEW_ROUND';
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        sendJson(client, {
          type: 'STATE',
          eventType,
          detail,
          state: game.getPublicStateForPlayer(client.playerId || null, { includeCards })
        });
      }
    }
  }

  game.on('stateChange', ({ eventType, detail }) => {
    broadcastState(eventType, detail);
  });

  wss.on('connection', (ws) => {
    ws.playerId = null;

    sendJson(ws, {
      type: 'STATE',
      eventType: 'INITIAL_SNAPSHOT',
      detail: null,
      state: game.getPublicStateForPlayer(null, { includeCards: true })
    });

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        sendJson(ws, { type: 'ERROR', message: 'Invalid JSON payload.' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') {
        sendJson(ws, { type: 'ERROR', message: 'Missing message type.' });
        return;
      }

      switch (msg.type) {
        case 'JOIN': {
          const user = await db.getUserByToken(msg.token);
          if (!user) {
            sendJson(ws, { type: 'AUTH_REQUIRED', message: 'Please register or log in first.' });
            return;
          }
          ws.playerId = user.id;
          const player = game.registerPlayer({ userId: user.id, name: user.username });
          sendJson(ws, {
            type: 'STATE',
            eventType: 'JOINED',
            detail: { playerId: player.id },
            state: game.getPublicStateForPlayer(player.id, { includeCards: true })
          });
          break;
        }

        case 'SELECT_CARD': {
          if (!ws.playerId) {
            sendJson(ws, { type: 'ACTION_RESULT', action: 'SELECT_CARD', ok: false, reason: 'Please register or log in first.' });
            return;
          }
          const result = await game.selectCard(ws.playerId, msg.cardId);
          sendJson(ws, { type: 'ACTION_RESULT', action: 'SELECT_CARD', ...result });
          break;
        }

        case 'RELEASE_CARD': {
          if (!ws.playerId) return;
          const result = await game.releaseCard(ws.playerId);
          sendJson(ws, { type: 'ACTION_RESULT', action: 'RELEASE_CARD', ...result });
          break;
        }

        case 'TOGGLE_DAUB': {
          if (!ws.playerId) return;
          const result = game.toggleDaub(ws.playerId, msg.row, msg.col);
          if (result.ok) {
            sendJson(ws, { type: 'DAUB_SYNC', daubed: result.daubed });
          }
          break;
        }

        case 'CLAIM_BINGO': {
          if (!ws.playerId) {
            sendJson(ws, { type: 'ACTION_RESULT', action: 'CLAIM_BINGO', ok: false, reason: 'Please register or log in first.' });
            return;
          }
          const result = await game.claimBingo(ws.playerId);
          sendJson(ws, { type: 'ACTION_RESULT', action: 'CLAIM_BINGO', ...result });
          break;
        }

        default:
          sendJson(ws, { type: 'ERROR', message: `Unknown message type: ${msg.type}` });
      }
    });

    ws.on('close', async () => {
      if (!ws.playerId) return;
      let stillConnected = false;
      for (const client of wss.clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN && client.playerId === ws.playerId) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        await game.disconnectPlayer(ws.playerId);
      }
    });
  });

  async function start() {
    if (typeof db.init === 'function') {
      await db.init();
    }
    if (botToken && options.startTelegramBot !== false) {
      telegramBot.start();
    }
    return new Promise((resolve) => {
      server.listen(port, () => {
        const address = server.address();
        resolve({ server, wss, game, db, telegramBot, port: address.port });
      });
    });
  }

  function stop() {
    telegramBot.stop();
    return new Promise((resolve) => {
      game.destroy();
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.close(() => {
        server.close(async () => {
          if (typeof db.close === 'function') {
            await db.close();
          }
          resolve();
        });
      });
    });
  }

  return { app, server, wss, game, db, start, stop };
}

if (require.main === module) {
  const instance = createBingoServer();
  instance.start().then(({ port, game }) => {
    console.log(`Online Multiplayer Bingo server running at http://localhost:${port}`);
    console.log(
      `Config: ${game.cardCount} cards | Min ${game.minPlayers} players | ${game.entryFee} ETB entry | ${Math.round(game.houseFeeRate * 100)}% house | ${game.selectionDurationMs / 1000}s wait | ${game.drawIntervalMs / 1000}s callout | ${game.resetDelayMs / 1000}s winner screen`
    );
  });
}

module.exports = { createBingoServer };
