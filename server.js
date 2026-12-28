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
const { CrashManager } = require('./src/crashManager');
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

function readBooleanEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).trim().toLowerCase());
}

function getEnvironmentSettings(options = {}) {
  const houseFeeRate = options.houseFeeRate ??
    (process.env.HOUSE_CUT_PERCENT !== undefined && process.env.HOUSE_CUT_PERCENT !== ''
      ? readNumberEnv('HOUSE_CUT_PERCENT', 10) / 100
      : readNumberEnv('HOUSE_FEE_RATE', 0.10));
  const selectionDurationMs = options.selectionDurationMs ??
    (process.env.WAITING_SECONDS !== undefined && process.env.WAITING_SECONDS !== ''
      ? readNumberEnv('WAITING_SECONDS', 60) * 1000
      : readNumberEnv('SELECTION_MS', 60_000));
  const drawIntervalMs = options.drawIntervalMs ??
    (process.env.CALL_OUT_SECONDS !== undefined && process.env.CALL_OUT_SECONDS !== ''
      ? readNumberEnv('CALL_OUT_SECONDS', 3) * 1000
      : readNumberEnv('DRAW_INTERVAL_MS', 3_000));
  const resetDelayMs = options.resetDelayMs ??
    (process.env.WINNER_SCREEN_SECONDS !== undefined && process.env.WINNER_SCREEN_SECONDS !== ''
      ? readNumberEnv('WINNER_SCREEN_SECONDS', 10) * 1000
      : readNumberEnv('RESET_DELAY_MS', 10_000));

  return {
    minDeposit: options.minDeposit ?? readNumberEnv('MIN_DEPOSIT', 1),
    minWithdraw: options.minWithdraw ?? readNumberEnv('MIN_WITHDRAW', 1),
    initialBalance: options.initialBalance ?? readNumberEnv('INITIAL_BALANCE', 0),
    registerBonus: options.registerBonus ?? readNumberEnv('REGISTER_BONUS', 100),
    referralBonus: options.referralBonus ?? readNumberEnv('REFERRAL_BONUS', 10),
    entryFee: options.entryFee ?? readNumberEnv('ENTRY_FEE', 10),
    houseCutPercent: options.houseCutPercent ?? houseFeeRate * 100,
    cardCount: options.cardCount ?? readNumberEnv('CARD_COUNT', 100),
    minPlayers: options.minPlayers ?? readNumberEnv('MIN_PLAYERS', 2),
    waitingSeconds: options.waitingSeconds ?? selectionDurationMs / 1000,
    callOutSeconds: options.callOutSeconds ?? drawIntervalMs / 1000,
    winnerScreenSeconds: options.winnerScreenSeconds ?? resetDelayMs / 1000,
    botEnabled: options.botEnabled ?? readBooleanEnv('BOT_ENABLED', true),
    aviatorEnabled: true,
    aviatorMinBet: 1,
    aviatorMaxBet: 100,
    botWinChancePercent: options.botWinChancePercent ??
      readNumberEnv('BOT_WIN_CHANCE_PERCENT', 100),
    appName: options.appName ?? process.env.APP_NAME ?? 'Bingo 75',
    supportContact: options.supportContact ?? process.env.SUPPORT_CONTACT ?? 'Contact @support for help.',
    depositInstructions: options.depositInstructions ?? process.env.DEPOSIT_INSTRUCTIONS ?? '',
    webAppUrl: options.webAppUrl ?? process.env.WEBAPP_URL ?? process.env.RENDER_EXTERNAL_URL ?? '',
    telegramBotUsername: options.telegramBotUsername ?? process.env.TELEGRAM_BOT_USERNAME ?? '',
    depositValidationApiUrl: options.depositValidationApiUrl ??
      (process.env.DEPOSIT_VALIDATION_API_URL || 'https://ethiodv.com.et/verify.php')
  };
}

function normalizeRuntimeSettings(input, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Settings must be an object.');
  }

  const next = { ...current };
  const numberRules = {
    aviatorMinBet: { min: 1, max: 100 },
    aviatorMaxBet: { min: 1, max: 100 },
    minDeposit: { min: 0, max: 100000 },
    minWithdraw: { min: 0, max: 100000 },
    initialBalance: { min: 0, max: 100000 },
    registerBonus: { min: 0, max: 100000 },
    referralBonus: { min: 0, max: 100000 },
    entryFee: { min: 0.01, max: 100000 },
    houseCutPercent: { min: 0, max: 100 },
    cardCount: { min: 2, max: 100, integer: true },
    minPlayers: { min: 2, max: 100, integer: true },
    waitingSeconds: { min: 0.01, max: 3600 },
    callOutSeconds: { min: 0.01, max: 300 },
    winnerScreenSeconds: { min: 0.01, max: 3600 },
    botWinChancePercent: { min: 0, max: 100 }
  };
  const booleanRules = {
    aviatorEnabled: {},
    botEnabled: {}
  };
  const stringRules = {
    appName: { min: 1, max: 64 },
    supportContact: { max: 250 },
    depositInstructions: { max: 1000 },
    webAppUrl: { max: 500, url: 'http' },
    telegramBotUsername: { max: 64 },
    depositValidationApiUrl: { max: 500, url: 'https' }
  };
  const allowedKeys = new Set([
    ...Object.keys(numberRules),
    ...Object.keys(booleanRules),
    ...Object.keys(stringRules)
  ]);
  const unknownKey = Object.keys(input).find((key) => !allowedKeys.has(key));
  if (unknownKey) throw new Error(`Setting "${unknownKey}" cannot be changed here.`);

  for (const [key, rule] of Object.entries(numberRules)) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] === 'boolean' || String(input[key]).trim() === '') {
      throw new Error(`${key} must be a number.`);
    }

    const value = Number(input[key]);
    if (
      !Number.isFinite(value) ||
      value < rule.min ||
      value > rule.max ||
      (rule.integer && !Number.isInteger(value))
    ) {
      throw new Error(`${key} must be between ${rule.min} and ${rule.max}${rule.integer ? ' (whole number)' : ''}.`);
    }
    next[key] = value;
  }

  for (const key of Object.keys(booleanRules)) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== 'boolean') {
      throw new Error(`${key} must be true or false.`);
    }
    next[key] = input[key];
  }

  for (const [key, rule] of Object.entries(stringRules)) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== 'string') throw new Error(`${key} must be text.`);
    const value = input[key].trim();
    if (rule.min && value.length < rule.min) throw new Error(`${key} cannot be empty.`);
    if (value.length > rule.max) throw new Error(`${key} must be ${rule.max} characters or fewer.`);
    if (rule.url && value) {
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        throw new Error(`${key} must be a valid URL.`);
      }
      if (rule.url === 'https' ? parsed.protocol !== 'https:' : !['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error(`${key} must use ${rule.url === 'https' ? 'HTTPS' : 'HTTP or HTTPS'}.`);
      }
    }
    next[key] = key === 'telegramBotUsername' ? value.replace(/^@/, '') : value;
  }

  if (next.minPlayers > next.cardCount) {
    throw new Error('Minimum players cannot exceed the number of cards.');
  }
  if (next.aviatorMinBet > next.aviatorMaxBet ||
      [next.aviatorMinBet, next.aviatorMaxBet].some(n => Math.round(n * 100) / 100 !== n)) {
    throw new Error('Aviator bet limits must use cents and the minimum must not exceed the maximum.');
  }
  return next;
}

function createBingoServer(options = {}) {
  const port = options.port ?? readNumberEnv('PORT', 3000);
  const environmentSettings = getEnvironmentSettings(options);
  let runtimeSettings = normalizeRuntimeSettings(environmentSettings, environmentSettings);
  const db = options.db || createDatabaseFromEnv({
    ...runtimeSettings
  });

  const game = new GameManager({
    db,
    cardCount: runtimeSettings.cardCount,
    minPlayers: runtimeSettings.minPlayers,
    entryFee: runtimeSettings.entryFee,
    houseFeeRate: runtimeSettings.houseCutPercent / 100,
    selectionDurationMs: runtimeSettings.waitingSeconds * 1000,
    drawIntervalMs: runtimeSettings.callOutSeconds * 1000,
    resetDelayMs: runtimeSettings.winnerScreenSeconds * 1000,
    botEnabled: runtimeSettings.botEnabled,
    botWinChancePercent: runtimeSettings.botWinChancePercent
  });

  const app = express();
  const crash = new CrashManager(db, () => broadcastState('BALANCE_UPDATED'));
  app.use(express.json({ limit: '1mb' }));
  const lobbyPage = path.join(__dirname, 'public', 'lobby', 'index.html');
  const bingoPage = path.join(__dirname, 'public', 'index.html');
  // Keep the small public flight assets in memory and give each version its own URL.
  const crashAssets = new Map();
  const crashAssetNames = ['style.css', 'integration.css', 'fair.js', 'audio.js', 'client.js'];
  function getCrashAsset(name) {
    const filename = path.join(__dirname, 'public', 'crash', name);
    const stat = fs.statSync(filename);
    let asset = crashAssets.get(name);
    if (!asset || asset.mtime !== stat.mtimeMs || asset.size !== stat.size) {
      const body = fs.readFileSync(filename);
      asset = { body, mtime: stat.mtimeMs, size: stat.size,
        version: crypto.createHash('sha256').update(body).digest('hex').slice(0, 20) };
      crashAssets.set(name, asset);
    }
    return asset;
  }
  app.get(['/crash', '/crash/', '/crash/index.html'], (_req, res) => {
    let html = fs.readFileSync(path.join(__dirname, 'public', 'crash', 'index.html'), 'utf8');
    for (const name of crashAssetNames) {
      const url = '/crash/' + name;
      html = html.replaceAll(url, url + '?v=' + getCrashAsset(name).version);
    }
    res.set('Cache-Control', 'no-cache').type('html').send(html);
  });
  app.get('/crash/:asset', (req, res, next) => {
    const name = req.params.asset;
    if (!crashAssetNames.includes(name)) return next();
    const asset = getCrashAsset(name);
    const versionMatches = req.query.v === asset.version;
    res.set('Cache-Control', versionMatches ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.set('ETag', '"' + asset.version + '"');
    return res.type(name.endsWith('.css') ? 'text/css' : 'application/javascript').send(asset.body);
  });
  app.get('/', (_req, res) => res.sendFile(lobbyPage));
  app.get('/index.html', (_req, res) => res.sendFile(lobbyPage));
  app.get('/bingo', (_req, res) => res.sendFile(bingoPage));
  app.get('/bingo/', (_req, res) => res.sendFile(bingoPage));
  app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
  app.get('/admin/login', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
  app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
    etag: true,
    immutable: false,
    setHeaders(res, filePath) {
      if (/\.(?:html|css|js)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
  });

  const adminSecret = options.adminSecret ?? (process.env.ADMIN_SECRET || '');
  const accountModificationPassword =
    options.accountModificationPassword ??
    (process.env.ACCOUNT_MODIFICATION_PASSWORD || '');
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
  for (const admin of adminUsers) {
    if (admin.role === 'super') admin.role = 'super-admin';
  }
  const superUsername = options.superAdminUsername ?? process.env.SUPER_ADMIN_USERNAME;
  const superPassword = options.superAdminPassword ?? process.env.SUPER_ADMIN_PASSWORD;
  if (superUsername && superPassword) {
    adminUsers.push({ username: superUsername, password: superPassword, role: 'super-admin' });
  }
  const adminUsernames = new Set();
  for (const admin of adminUsers) {
    if (!admin || typeof admin.username !== 'string' || !admin.username.trim() ||
        typeof admin.password !== 'string' || !admin.password ||
        !['read-only', 'read-write', 'super-admin'].includes(admin.role)) {
      throw new Error('Each admin must have a username, password, and read-only, read-write, or super-admin role.');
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
  let botToken = options.telegramBotToken ?? (process.env.TELEGRAM_BOT_TOKEN || '');
  const botApiSecret = options.botApiSecret ?? (process.env.BOT_API_SECRET || '');
  let depositAccountName = process.env.DEPOSIT_ACCOUNT_NAME || '';
  let depositAccountNumber = process.env.DEPOSIT_ACCOUNT_NUMBER || '';
  let depositValidationUsername = process.env.DEPOSIT_VALIDATION_USERNAME || '';
  let depositValidationSecret = process.env.DEPOSIT_VALIDATION_SECRET || '';
  const depositValidator = options.depositValidator ?? ((deposit) => validateDeposit({
    ...deposit,
    env: {
      ...process.env,
      DEPOSIT_VALIDATION_API_URL: runtimeSettings.depositValidationApiUrl,
      DEPOSIT_ACCOUNT_NAME: depositAccountName,
      DEPOSIT_ACCOUNT_NUMBER: depositAccountNumber,
      DEPOSIT_VALIDATION_USERNAME: depositValidationUsername,
      DEPOSIT_VALIDATION_SECRET: depositValidationSecret
    }
  }));

  const telegramBot = new TelegramBingoBot({
    token: botToken,
    appName: runtimeSettings.appName,
    botUsername: runtimeSettings.telegramBotUsername,
    webAppUrl: runtimeSettings.webAppUrl,
    supportContact: runtimeSettings.supportContact,
    depositInstructions: runtimeSettings.depositInstructions,
    validateDeposit: depositValidator,
    db,
    onBalanceUpdated: () => broadcastState('BALANCE_UPDATED')
  });

  function applyRuntimeSettings(settings, { startup = false } = {}) {
    runtimeSettings = settings;
    crash.configure(settings.aviatorEnabled, settings.aviatorMinBet, settings.aviatorMaxBet);
    db.minDeposit = settings.minDeposit;
    db.minWithdraw = settings.minWithdraw;
    db.initialBalance = settings.initialBalance;
    db.registerBonus = settings.registerBonus;
    db.referralBonus = settings.referralBonus;
    telegramBot.appName = settings.appName;
    game.appName = settings.appName;
    telegramBot.botUsername = settings.telegramBotUsername;
    telegramBot.webAppUrl = settings.webAppUrl;
    telegramBot.supportContact = settings.supportContact;
    telegramBot.depositInstructions = settings.depositInstructions;

    return game.updateSettings({
      cardCount: settings.cardCount,
      minPlayers: settings.minPlayers,
      entryFee: settings.entryFee,
      houseFeeRate: settings.houseCutPercent / 100,
      selectionDurationMs: settings.waitingSeconds * 1000,
      drawIntervalMs: settings.callOutSeconds * 1000,
      resetDelayMs: settings.winnerScreenSeconds * 1000,
      botEnabled: settings.botEnabled,
      botWinChancePercent: settings.botWinChancePercent
    }, { deferUntilNextRound: !startup });
  }

  applyRuntimeSettings(runtimeSettings, { startup: true });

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
      if (!['read-write', 'super-admin'].includes(req.admin.role)) {
        return res.status(403).json({ ok: false, reason: 'Read-write admin access is required.' });
      }

      return next();
    });
  }

  function requireSuperAdmin(req, res, next) {
    return requireAdmin(req, res, () => {
      if (req.admin.role !== 'super-admin') {
        return res.status(403).json({ ok: false, reason: 'Super admin access is required.' });
      }
      return next();
    });
  }

  function requireAccountPassword(req, res, next) {
    if (!accountModificationPassword) {
      return res.status(503).json({
        ok: false,
        reason: 'Account modification password is not configured.'
      });
    }
    const provided = String(req.body?.specialPassword || '');
    const expected = Buffer.from(accountModificationPassword, 'utf8');
    const supplied = Buffer.from(provided, 'utf8');
    if (
      supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected)
    ) {
      return res.status(401).json({
        ok: false,
        reason: 'Invalid account modification password.'
      });
    }
    return next();
  }

  function safeStringEqual(left, right) {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  app.post('/api/admin/login', async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const admin = await db.verifyAdmin(username, password);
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

  app.get('/api/admin/admins', requireSuperAdmin, async (_req, res) => {
    return res.json({ ok: true, admins: await db.listAdmins() });
  });

  app.post('/api/admin/admins', requireSuperAdmin, async (req, res) => {
    const result = await db.createAdmin(req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.put('/api/admin/admins/:id', requireSuperAdmin, async (req, res) => {
    const result = await db.updateAdmin(req.params.id, req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.delete('/api/admin/admins/:id', requireSuperAdmin, async (req, res) => {
    const result = await db.deleteAdmin(req.params.id);
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.put('/api/admin/transactions/:id', requireSuperAdmin, async (req, res) => {
    const result = await db.updateTransaction(req.params.id, req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.get('/api/admin/integrations', requireSuperAdmin, (_req, res) => {
    return res.json({
      ok: true,
      integrations: {
        telegramBotTokenConfigured: Boolean(botToken),
        depositAccountName,
        depositAccountNumber,
        depositValidationUsername,
        depositValidationSecretConfigured: Boolean(depositValidationSecret)
      }
    });
  });

  app.put('/api/admin/integrations', requireSuperAdmin, async (req, res) => {
    if (Object.hasOwn(req.body || {}, 'telegramBotToken')) {
      botToken = String(req.body.telegramBotToken || '').trim();
      telegramBot.token = botToken;
      process.env.TELEGRAM_BOT_TOKEN = botToken;
      if (botToken && !telegramBot.running && options.startTelegramBot !== false) telegramBot.start();
    }
    if (Object.hasOwn(req.body || {}, 'depositAccountName')) {
      depositAccountName = String(req.body.depositAccountName || '').trim();
      process.env.DEPOSIT_ACCOUNT_NAME = depositAccountName;
    }
    if (Object.hasOwn(req.body || {}, 'depositAccountNumber')) {
      depositAccountNumber = String(req.body.depositAccountNumber || '').trim();
      process.env.DEPOSIT_ACCOUNT_NUMBER = depositAccountNumber;
    }
    if (Object.hasOwn(req.body || {}, 'depositValidationUsername')) {
      depositValidationUsername = String(req.body.depositValidationUsername || '').trim();
      process.env.DEPOSIT_VALIDATION_USERNAME = depositValidationUsername;
    }
    if (Object.hasOwn(req.body || {}, 'depositValidationSecret')) {
      const secret = String(req.body.depositValidationSecret || '');
      if (secret) {
        depositValidationSecret = secret;
        process.env.DEPOSIT_VALIDATION_SECRET = secret;
      }
    }
    if (typeof db.saveIntegrationSettings === 'function') {
      await db.saveIntegrationSettings({
        telegramBotToken: botToken,
        depositAccountName,
        depositAccountNumber,
        depositValidationUsername,
        depositValidationSecret
      });
    }
    return res.json({
      ok: true,
      integrations: {
        telegramBotTokenConfigured: Boolean(botToken),
        depositAccountName,
        depositAccountNumber,
        depositValidationUsername,
        depositValidationSecretConfigured: Boolean(depositValidationSecret)
      }
    });
  });

  app.post('/api/admin/system/reset', requireSuperAdmin, async (req, res) => {
    if (String(req.body?.confirmation || '') !== 'RESET SYSTEM') {
      return res.status(400).json({ ok: false, reason: 'Type RESET SYSTEM to confirm.' });
    }
    if (typeof db.resetSystem !== 'function') {
      return res.status(503).json({ ok: false, reason: 'System reset is unavailable.' });
    }
    try {
      await db.resetSystem();
      telegramBot.stop();
      botToken = '';
      telegramBot.token = '';
      depositAccountName = '';
      depositAccountNumber = '';
      depositValidationUsername = '';
      depositValidationSecret = '';
      delete process.env.TELEGRAM_BOT_TOKEN;
      delete process.env.DEPOSIT_ACCOUNT_NAME;
      delete process.env.DEPOSIT_ACCOUNT_NUMBER;
      delete process.env.DEPOSIT_VALIDATION_USERNAME;
      delete process.env.DEPOSIT_VALIDATION_SECRET;

      const freshSettings = normalizeRuntimeSettings(
        getEnvironmentSettings(options),
        getEnvironmentSettings(options)
      );
      runtimeSettings = freshSettings;
      applyRuntimeSettings(freshSettings, { startup: true });
      game.resetSystem();
      return res.json({ ok: true, message: 'System reset completed. Admin accounts were preserved.' });
    } catch (error) {
      return res.status(500).json({ ok: false, reason: error.message });
    }
  });

  app.get('/api/admin/settings', requireAdmin, (_req, res) => {
    return res.json({
      ok: true,
      settings: runtimeSettings,
      pendingGameChanges: Boolean(game.pendingSettings)
    });
  });

  app.put('/api/admin/settings', requireAdminWrite, async (req, res) => {
    if (typeof db.saveAppSettings !== 'function') {
      return res.status(503).json({ ok: false, reason: 'Settings storage is unavailable.' });
    }
    let settings;
    try {
      settings = normalizeRuntimeSettings(req.body, runtimeSettings);
    } catch (error) {
      return res.status(400).json({ ok: false, reason: error.message });
    }
    try {
      await db.saveAppSettings(settings);
      const gameSettingsApply = applyRuntimeSettings(settings);
      return res.json({
        ok: true,
        settings,
        gameSettingsApply,
        pendingGameChanges: Boolean(game.pendingSettings)
      });
    } catch (error) {
      return res.status(500).json({ ok: false, reason: error.message });
    }
  });

  app.post('/api/admin/logout', requireAdmin, (req, res) => {
    const token = extractToken(req);
    if (token) adminSessions.delete(token);
    return res.json({ ok: true });
  });

  app.get('/api/admin/stats', requireAdmin, async (_req, res) => {
    return res.json({ ok: true, stats: await db.getAdminStats() });
  });

  app.get('/api/admin/analytics', requireAdmin, async (_req, res) => {
    if (typeof db.getAdminAnalytics !== 'function') {
      return res.status(503).json({ ok: false, reason: 'Analytics storage is unavailable.' });
    }
    return res.json({ ok: true, analytics: await db.getAdminAnalytics() });
  });

  app.post('/api/admin/accounts/numbers', requireAdminWrite, requireAccountPassword, async (req, res) => {
    if (typeof db.saveSystemAccountNumbers !== 'function') {
      return res.status(503).json({ ok: false, reason: 'Account storage is unavailable.' });
    }
    const result = await db.saveSystemAccountNumbers(req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.post('/api/admin/accounts/transfer', requireAdminWrite, requireAccountPassword, async (req, res) => {
    if (typeof db.transferSystemBalance !== 'function') {
      return res.status(503).json({ ok: false, reason: 'Account transfer is unavailable.' });
    }
    const result = await db.transferSystemBalance(
      req.body?.from,
      req.body?.to,
      req.body?.amount
    );
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.post('/api/admin/accounts/deposit', requireAdminWrite, requireAccountPassword, async (req, res) => {
    if (typeof db.depositSystemAccount !== 'function') {
      return res.status(503).json({ ok: false, reason: 'External account deposit is unavailable.' });
    }
    const result = await db.depositSystemAccount(
      req.body?.to,
      req.body?.amount,
      req.body?.externalAccountNumber
    );
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.get('/api/admin/game', requireAdmin, (_req, res) => {
    return res.json({ ok: true, state: game.getPublicStateForPlayer(null, { includeCards: false }) });
  });

  app.get('/api/admin/bots', requireAdmin, async (_req, res) => {
    const bots = await db.listManagedBots();
    return res.json({ ok: true, bots });
  });

  app.get('/api/admin/ads', requireAdmin, async (_req, res) => {
    return res.json({ ok: true, ads: await db.listAds() });
  });

  app.post('/api/admin/ads', requireAdminWrite, async (req, res) => {
    const result = await db.createAd(req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.put('/api/admin/ads/:id', requireAdminWrite, async (req, res) => {
    const result = await db.updateAd(req.params.id, req.body || {});
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.delete('/api/admin/ads/:id', requireAdminWrite, async (req, res) => {
    const result = await db.deleteAd(req.params.id);
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.get('/api/ads', async (_req, res) => {
    const ads = await db.listAds();
    const now = Date.now();
    const active = ads.filter((ad) =>
      ad.enabled &&
      (!ad.startsAt || ad.startsAt <= now) &&
      (!ad.endsAt || ad.endsAt >= now)
    );
    return res.json({ ok: true, ads: active });
  });

  app.get('/api/round-duration-estimate', async (_req, res) => {
    if (typeof db.getAverageRoundDrawnCount !== 'function') {
      return res.status(503).json({
        ok: false,
        reason: 'Round duration estimates are unavailable.'
      });
    }
    try {
      const averageDrawnCount = await db.getAverageRoundDrawnCount();
      return res.json({ ok: true, averageDrawnCount });
    } catch (error) {
      console.error('Failed to load historical round duration:', error);
      return res.status(500).json({
        ok: false,
        reason: 'Could not load historical round duration.'
      });
    }
  });

  app.post('/api/admin/bots', requireAdminWrite, async (req, res) => {
    const result = await db.createManagedBot({
      name: req.body?.name,
      type: req.body?.type,
      balance: req.body?.balance,
      winChance: req.body?.winChance,
      enabled: req.body?.enabled
    });
    if (!result.ok) return res.status(400).json(result);
    await game.syncManagedBots();
    return res.json(result);
  });

  app.put('/api/admin/bots/:id', requireAdminWrite, async (req, res) => {
    const result = await db.updateManagedBot(req.params.id, req.body || {});
    if (!result.ok) return res.status(400).json(result);
    await game.syncManagedBots();
    return res.json(result);
  });

  app.post('/api/admin/bots/:id/balance', requireAdminWrite, async (req, res) => {
    if (typeof db.adjustManagedBotBalance !== 'function') {
      return res.status(503).json({ ok: false, reason: 'Bot account management is unavailable.' });
    }
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      return res.status(400).json({ ok: false, reason: 'Adjustment amount must be non-zero.' });
    }
    const result = await db.adjustManagedBotBalance(
      req.params.id,
      amount,
      String(req.body?.reason || '').trim()
    );
    if (!result.ok) return res.status(400).json(result);
    await game.syncManagedBots();
    return res.json(result);
  });

  app.delete('/api/admin/bots/:id', requireAdminWrite, async (req, res) => {
    const result = await db.deleteManagedBot(req.params.id);
    if (!result.ok) return res.status(400).json(result);
    await game.syncManagedBots();
    return res.json(result);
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

  app.delete('/api/admin/users/:id', requireAdminWrite, async (req, res) => {
    const result = await db.deleteUser(req.params.id);
    if (!result.ok) return res.status(404).json(result);
    game.deletePlayer(req.params.id);
    for (const client of wss.clients) {
      if (client.playerId === req.params.id) {
        client.playerId = null;
        sendJson(client, {
          type: 'AUTH_REQUIRED',
          message: 'Your account was deleted. Please register again.'
        });
      }
    }
    broadcastState('BALANCE_UPDATED');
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
        `✅ <b>Withdrawal Approved!</b>\nAmount: <b>${tx.amountAbs.toFixed(2)} ETB</b>\nTelebirr phone: <b>${tx.accountNumber || ''}</b> (${tx.accountName || ''})\nFunds have been sent!`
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

  app.get('/api/admin/aviator', requireAdmin, async (_req, res) => {
    try {
      const types = ['CRASH_BET', 'CRASH_PAYOUT', 'CRASH_REFUND', 'CRASH_HOUSE'];
      const lists = await Promise.all(types.map(type => db.listAdminTransactions({ type, limit: 30 })));
      const transactions = lists.flat().sort((a, b) => Number(b.time) - Number(a.time)).slice(0, 60);
      return res.json({ ok: true, aviator: crash.adminSnapshot(), transactions });
    } catch {
      return res.status(500).json({ ok: false, reason: 'Could not load Aviator activity.' });
    }
  });

  app.put('/api/admin/aviator/settings', requireAdminWrite, async (req, res) => {
    try {
      const { enabled, minBet, maxBet } = req.body || {};
      if (typeof enabled !== 'boolean' || typeof minBet !== 'number' || typeof maxBet !== 'number') {
        return res.status(400).json({ ok: false, reason: 'Provide the enabled state and both bet limits.' });
      }
      const settings = normalizeRuntimeSettings({
        aviatorEnabled: enabled, aviatorMinBet: minBet, aviatorMaxBet: maxBet
      }, runtimeSettings);
      await crash.run(async () => {
        await db.saveAppSettings(settings);
        runtimeSettings = settings;
        crash.configure(enabled, minBet, maxBet);
      });
      return res.json({ ok: true, aviator: crash.adminSnapshot() });
    } catch (error) {
      return res.status(400).json({ ok: false, reason: error.message || 'Could not save Aviator settings.' });
    }
  });

  // Both games use the existing Telegram session and account wallet.
  app.get('/api/lobby/config', (_req, res) => {
    res.json({ ok: true, botUsername: telegramBot.botUsername || '',
      supportContact: runtimeSettings.supportContact || '',
      minDeposit: runtimeSettings.minDeposit, minWithdraw: runtimeSettings.minWithdraw,
      maxDepositRequest: 100000,
      termsUrl: /^https:\/\//i.test(process.env.LOBBY_TERMS_URL || '') ? process.env.LOBBY_TERMS_URL : '',
      responsibleUrl: /^https:\/\//i.test(process.env.LOBBY_RESPONSIBLE_URL || '') ? process.env.LOBBY_RESPONSIBLE_URL : '' });
  });
  app.get('/api/lobby/state', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) return res.status(401).json({ ok: false, reason: 'Please open this app from Telegram.' });
      return res.json({ ok: true, user: { id: user.id, username: user.username,
        balance: Number(user.balance), bonusBalance: Number(user.bonusBalance || 0) },
        bigWins: crash.bigWins });
    } catch {
      return res.status(500).json({ ok: false, reason: 'Could not load lobby.' });
    }
  });
  // Placeholder payment methods record a request for review and never credit cash.
  app.post('/api/lobby/deposit', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) return res.status(401).json({ ok: false, reason: 'Please open this app from Telegram.' });
      const amount = Number(req.body?.amount);
      const method = req.body?.method;
      if (!Number.isFinite(amount) || amount <= 0 || amount < runtimeSettings.minDeposit || amount > 100000 ||
          Math.round(amount * 100) / 100 !== amount || !['stars', 'crypto', 'card'].includes(method)) {
        return res.status(400).json({ ok: false, reason: 'Choose a valid amount and payment method.' });
      }
      let id = crypto.randomUUID();
      const note = 'Lobby deposit request via ' + method;
      if (db.pool) {
        await db.pool.query(
          'INSERT INTO bingo_transactions (id,type,status,amount,user_id,note,created_at) VALUES (?,?,?,?,?,?,?)',
          [id, 'DEPOSIT_REQUEST', 'PENDING', amount, user.id, note, Date.now()]
        );
      } else {
        id = db.recordTx('DEPOSIT_REQUEST', amount, user.id, note, { status: 'PENDING' }).id;
      }
      return res.json({ ok: true, id, status: 'PENDING' });
    } catch {
      return res.status(500).json({ ok: false, reason: 'Could not record the deposit request.' });
    }
  });
  app.post('/api/lobby/withdraw', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) return res.status(401).json({ ok: false, reason: 'Please open this app from Telegram.' });
      const amount = Number(req.body?.amount);
      const type = req.body?.destinationType;
      const destination = String(req.body?.destination || '').trim();
      const network = String(req.body?.network || '').trim();
      if (!Number.isFinite(amount) || amount <= 0 || amount < runtimeSettings.minWithdraw || amount > 9999999999.99 ||
          Math.round(amount * 100) / 100 !== amount || !['telegram', 'crypto'].includes(type) ||
          destination.length < 3 || destination.length > 128 ||
          (type === 'crypto' && (network.length < 2 || network.length > 32))) {
        return res.status(400).json({ ok: false, reason: 'Check the amount and destination details.' });
      }
      const accountName = type === 'telegram' ? 'Telegram Wallet' : 'Crypto ' + network;
      const result = await db.withdraw(user.id, amount, { accountNumber: destination, accountName });
      if (!result.ok) return res.status(400).json(result);
      broadcastState('BALANCE_UPDATED');
      return res.json({ ok: true, status: 'PENDING', balance: result.balance, transaction: result.transaction });
    } catch {
      return res.status(500).json({ ok: false, reason: 'Could not complete the withdrawal request.' });
    }
  });
  app.get('/api/crash/state', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) return res.status(401).json({ ok: false, reason: 'Please open the game from Telegram.' });
      const state = await crash.run(async () => {
        await crash.advance(Date.now());
        return crash.snapshot(user.id);
      });
      const fresh = db.userCache?.get(user.id) || user;
      return res.json({ ok: true, state, user: db.sanitizeUser(fresh) });
    } catch (error) {
      return res.status(500).json({ ok: false, reason: 'Could not load flight state.' });
    }
  });

  app.post('/api/crash/action', async (req, res) => {
    try {
      const user = await db.getUserByToken(extractToken(req));
      if (!user) return res.status(401).json({ ok: false, reason: 'Please open the game from Telegram.' });
      const state = await crash.action(user, req.body || {});
      // Wallet settlement refreshes the shared user cache before the action completes.
      const fresh = db.userCache?.get(user.id) || user;
      return res.json({ ok: true, state, user: db.sanitizeUser(fresh) });
    } catch (error) {
      return res.status(400).json({ ok: false, reason: error.message || 'Action failed.' });
    }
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
      const submittedTransactionNumber = req.body?.transactionNumber ?? req.body?.transactionId;
      const transactionNumber = submittedTransactionNumber
        ? String(submittedTransactionNumber).trim()
        : null;
      const screenshot = req.file
        ? req.file.buffer
        : typeof req.body?.screenshot === 'string'
          ? Buffer.from(req.body.screenshot.replace(/^data:image\/[^;]+;base64,/i, ''), 'base64')
          : null;

      if (!transactionNumber && !screenshot) {
        return res.status(400).json({ ok: false, reason: 'Receipt screenshot is required.' });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ ok: false, reason: 'Valid positive deposit amount is required.' });
      }

      const validation = await depositValidator({
        screenshot,
        transactionNumber,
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
        : screenshot ? 'upload:receipt' : null;

      const result = await db.deposit(user.id, validation.amount, { screenshotRef });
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
      const { amount, accountName } = req.body || {};
      const telebirrPhoneNumber = req.body?.telebirrPhoneNumber ?? req.body?.accountNumber;
      if (!telebirrPhoneNumber || String(telebirrPhoneNumber).trim().length < 3) {
        return res.status(400).json({ ok: false, reason: 'Valid Telebirr phone number is required.' });
      }
      if (!accountName || String(accountName).trim().length < 2) {
        return res.status(400).json({ ok: false, reason: 'Account holder name is required.' });
      }
      const result = await db.withdraw(user.id, amount, {
        accountNumber: telebirrPhoneNumber,
        accountName
      });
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

  app.get('/health', requireAdmin, (_req, res) => {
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

  app.get('/api/public-config', (_req, res) => {
    res.json({
      ok: true,
      config: {
        minDeposit: runtimeSettings.minDeposit,
        minWithdraw: runtimeSettings.minWithdraw,
        depositInstructions: runtimeSettings.depositInstructions
      }
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastState(eventType, detail = null) {
    const includeCards =
      eventType === 'NEW_ROUND' ||
      eventType === 'CONFIG_UPDATED' ||
      eventType === 'NEXT_ROUND_CARD_HELD' ||
      eventType === 'NEXT_ROUND_CARD_RELEASED';
    const payloadByPlayer = new Map();
    const serializedByPlayer = new Map();
    for (const client of wss.clients) {
      if (client.crashFeed) continue;
      if (client.readyState === WebSocket.OPEN) {
        const playerKey = client.playerId || 'spectator';
        let payloadState = payloadByPlayer.get(playerKey);
        if (!payloadState) {
          payloadState = game.getPublicStateForPlayer(client.playerId || null, { includeCards });
          payloadByPlayer.set(playerKey, payloadState);
        }
        let serialized = serializedByPlayer.get(playerKey);
        if (!serialized) {
          serialized = JSON.stringify({
            type: 'STATE',
            eventType,
            detail,
            state: payloadState
          });
          serializedByPlayer.set(playerKey, serialized);
        }
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    }
  }

  game.on('stateChange', ({ eventType, detail }) => {
    broadcastState(eventType, detail);
  });

  wss.on('connection', (ws) => {
    ws.playerId = null;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    sendJson(ws, {
      type: 'STATE',
      eventType: 'INITIAL_SNAPSHOT',
      detail: null,
      state: game.getPublicStateForPlayer(null, { includeCards: true })
    });

    ws.on('message', async (raw) => {
      if (raw.length > 16 * 1024) {
        sendJson(ws, { type: 'ERROR', message: 'Message is too large.' });
        return;
      }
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
        case 'CRASH_SUBSCRIBE': {
          ws.crashFeed = true;
          const frame = crash.flightFrame();
          if (frame) sendJson(ws, { type: 'CRASH_CLOCK', frame });
          break;
        }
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
          if (!result.ok && Array.isArray(result.daubed)) {
            sendJson(ws, { type: 'DAUB_SYNC', daubed: result.daubed });
          }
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

  const crashClockTimer = setInterval(() => {
    let payload;
    for (const client of wss.clients) {
      if (!client.crashFeed || client.readyState !== WebSocket.OPEN) continue;
      if (!payload) payload = JSON.stringify({ type: 'CRASH_CLOCK', frame: crash.flightFrame() });
      client.send(payload);
    }
  }, 100);
  crashClockTimer.unref();

  const websocketHeartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 30000);
  websocketHeartbeat.unref();

  async function start() {
    if (typeof db.init === 'function') {
      await db.init();
    }
    await crash.init();
    const persistedRoundNumber = typeof db.getCurrentRoundNumber === 'function'
      ? await db.getCurrentRoundNumber()
      : 0;
    game.roundNumber = Math.max(0, Number(persistedRoundNumber) || 0) + 1;
    if (typeof db.setCurrentRoundNumber === 'function') {
      await db.setCurrentRoundNumber(game.roundNumber);
    }
    if (typeof db.getIntegrationSettings === 'function') {
      const integrations = await db.getIntegrationSettings();
      if (Object.hasOwn(integrations, 'telegramBotToken') && integrations.telegramBotToken) {
        botToken = integrations.telegramBotToken;
        telegramBot.token = botToken;
      }
      if (Object.hasOwn(integrations, 'depositAccountName')) depositAccountName = integrations.depositAccountName;
      if (Object.hasOwn(integrations, 'depositAccountNumber')) depositAccountNumber = integrations.depositAccountNumber;
      if (Object.hasOwn(integrations, 'depositValidationUsername')) depositValidationUsername = integrations.depositValidationUsername;
      if (Object.hasOwn(integrations, 'depositValidationSecret')) depositValidationSecret = integrations.depositValidationSecret;
    }
    if (typeof db.ensureAdminAccounts === 'function') {
      await db.ensureAdminAccounts(adminUsers);
    }
    game.ensureBotPlayer();
    await game.syncManagedBots();
    if (typeof db.getAppSettings === 'function') {
      const savedSettings = await db.getAppSettings();
      if (savedSettings) {
        applyRuntimeSettings(normalizeRuntimeSettings(savedSettings, runtimeSettings), { startup: true });
      }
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

  async function stop() {
    telegramBot.stop();
    clearInterval(websocketHeartbeat);
    clearInterval(crashClockTimer);
    await crash.stop().catch(error => console.error('Crash shutdown refund failed:', error.message));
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
