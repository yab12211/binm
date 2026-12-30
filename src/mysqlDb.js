const crypto = require('crypto');
const mysql = require('mysql2/promise');

class MySQLDB {
  constructor(options = {}) {
    this.initialBalance = options.initialBalance ?? 0;
    this.registerBonus = options.registerBonus ?? 100;
    this.referralBonus = Math.max(0, Number(options.referralBonus ?? 10) || 0);
    this.minDeposit = options.minDeposit ?? 1;
    this.minWithdraw = options.minWithdraw ?? 1;
    this.connectionConfig = options.connectionConfig || {};
    this.databaseUrl = options.databaseUrl || null;
    this.pool = null;
    this.houseBalance = 0;
    this.botBalance = Math.max(0, Number(options.botAccountBalance ?? 100000) || 0);
    this.bonusAccountBalance = Math.max(0, Number(options.bonusAccountBalance ?? 100000) || 0);
    this.referralAccountBalance = Math.max(0, Number(options.referralAccountBalance ?? 100000) || 0);
    this.systemAccountNumbers = {
      house: '',
      bonus: '',
      referral: '',
      bot: ''
    };
    this.userCache = new Map();
  }

  hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return `${salt}:${hash}`;
  }

  verifyPassword(password, stored) {
    const [salt, originalHash] = String(stored).split(':');
    if (!salt || !originalHash) return false;
    const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(originalHash, 'hex'));
  }

  sanitizeUser(user) {
    if (!user) return null;
    const balance = Number(Number(user.balance || 0).toFixed(2));
    const bonusBalance = Number(Number(user.bonus_balance ?? user.bonusBalance ?? 0).toFixed(2));
    return {
      id: user.id,
      username: user.username,
      phoneNumber: user.phone_number ?? user.phoneNumber ?? null,
      telegramId: user.telegram_id ?? user.telegramId ?? null,
      referralCode: user.referral_code ?? user.referralCode ?? null,
      suspended: Boolean(Number(user.suspended ?? 0)),
      balance,
      bonusBalance,
      totalBalance: Number((balance + bonusBalance).toFixed(2)),
      createdAt: Number(user.created_at ?? user.createdAt)
    };
  }

  async init() {
    if (this.databaseUrl) {
      const { ssl } = this.connectionConfig;
      this.pool = mysql.createPool({
        uri: this.databaseUrl,
        ...(ssl ? { ssl } : {}),
        connectTimeout: 20000,
        waitForConnections: true,
        connectionLimit: 5,
        allowPublicKeyRetrieval: true
      });
    } else {
      const { host, port, user, password, database, ssl } = this.connectionConfig;
      const poolOpts = {
        host,
        port,
        user,
        password,
        database,
        ...(ssl ? { ssl } : {}),
        connectTimeout: 20000,
        waitForConnections: true,
        connectionLimit: 5,
        allowPublicKeyRetrieval: true,
      };

      this.pool = mysql.createPool(poolOpts);
      try {
        await this.pool.query('SELECT 1');
      } catch (err) {
        if (err && err.code === 'ER_BAD_DB_ERROR' && database) {
          await this.pool.end().catch(() => {});
          const bootstrap = await mysql.createConnection({
            host,
            port,
            user,
            password,
            ...(ssl ? { ssl } : {}),
            connectTimeout: 20000
          });
          await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${database.replace(/`/g, '')}\``);
          await bootstrap.end();
          this.pool = mysql.createPool(poolOpts);
        } else {
          throw err;
        }
      }
    }

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_users (
        id VARCHAR(36) PRIMARY KEY,
        username VARCHAR(24) NOT NULL,
        username_lower VARCHAR(24) NOT NULL UNIQUE,
        phone_number VARCHAR(32) NULL,
        telegram_id VARCHAR(64) NULL,
        suspended TINYINT(1) NOT NULL DEFAULT 0,
        password_hash VARCHAR(255) NOT NULL,
        balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        bonus_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        referral_code VARCHAR(16) NULL,
        referred_by_user_id VARCHAR(36) NULL,
        referral_rewarded_at BIGINT NULL,
        created_at BIGINT NOT NULL
      )
    `);

    const userAlters = [
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS bonus_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS phone_number VARCHAR(32) NULL',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS telegram_id VARCHAR(64) NULL',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS suspended TINYINT(1) NOT NULL DEFAULT 0',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(16) NULL',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS referred_by_user_id VARCHAR(36) NULL',
      'ALTER TABLE bingo_users ADD COLUMN IF NOT EXISTS referral_rewarded_at BIGINT NULL'
    ];
    for (const sql of userAlters) {
      await this.pool.query(sql).catch(() => {});
    }
    await this.pool.query('CREATE UNIQUE INDEX idx_bingo_users_referral_code ON bingo_users (referral_code)').catch(() => {});

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_sessions (
        token VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        created_at BIGINT NOT NULL,
        INDEX idx_user_id (user_id)
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_house (
        id INT PRIMARY KEY,
        balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        bonus_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        referral_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        bot_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        house_account_number VARCHAR(128) NULL,
        bonus_account_number VARCHAR(128) NULL,
        referral_account_number VARCHAR(128) NULL,
        bot_account_number VARCHAR(128) NULL,
        accounts_initialized TINYINT(1) NOT NULL DEFAULT 0
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_managed_bots (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(24) NOT NULL,
        bot_type VARCHAR(16) NOT NULL,
        balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        win_chance DECIMAL(5, 2) NOT NULL DEFAULT 100.00,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_ads (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        placement VARCHAR(16) NOT NULL,
        title VARCHAR(120) NOT NULL,
        message VARCHAR(1000) NOT NULL,
        image_url VARCHAR(1000) NULL,
        action_url VARCHAR(1000) NULL,
        starts_at BIGINT NULL,
        ends_at BIGINT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `).catch(() => {});

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_app_settings (
        setting_key VARCHAR(64) PRIMARY KEY,
        setting_value TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_admins (
        id VARCHAR(36) PRIMARY KEY,
        username VARCHAR(64) NOT NULL,
        username_lower VARCHAR(64) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(16) NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `).catch(() => {});

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_transactions (
        id VARCHAR(36) PRIMARY KEY,
        type VARCHAR(32) NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED',
        amount DECIMAL(12, 2) NOT NULL,
        user_id VARCHAR(36) NULL,
        transaction_id VARCHAR(128) NULL,
        screenshot_ref VARCHAR(512) NULL,
        account_number VARCHAR(128) NULL,
        account_name VARCHAR(128) NULL,
        note VARCHAR(255) NOT NULL,
        created_at BIGINT NOT NULL
      )
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bingo_rounds (
        id VARCHAR(36) PRIMARY KEY,
        round_number INT NOT NULL,
        result VARCHAR(16) NOT NULL,
        winner_user_id VARCHAR(64) NULL,
        card_id INT NULL,
        prize DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        total_income DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        house_cut DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        drawn_count INT NOT NULL DEFAULT 0,
        finish_reason VARCHAR(255) NULL,
        created_at BIGINT NOT NULL,
        INDEX idx_round_created_at (created_at),
        INDEX idx_round_number (round_number)
      )
    `);

    const txAlters = [
      "ALTER TABLE bingo_transactions ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED'",
      'ALTER TABLE bingo_transactions ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(128) NULL',
      'ALTER TABLE bingo_transactions ADD COLUMN IF NOT EXISTS screenshot_ref VARCHAR(512) NULL',
      'ALTER TABLE bingo_transactions ADD COLUMN IF NOT EXISTS account_number VARCHAR(128) NULL',
      'ALTER TABLE bingo_transactions ADD COLUMN IF NOT EXISTS account_name VARCHAR(128) NULL'
    ];
    for (const sql of txAlters) {
      await this.pool.query(sql).catch(() => {});
    }

    const houseColumns = [
      ['bot_balance', 'DECIMAL(12, 2) NOT NULL DEFAULT 0.00'],
      ['bonus_balance', 'DECIMAL(12, 2) NOT NULL DEFAULT 0.00'],
      ['referral_balance', 'DECIMAL(12, 2) NOT NULL DEFAULT 0.00'],
      ['accounts_initialized', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['house_account_number', 'VARCHAR(128) NULL'],
      ['bonus_account_number', 'VARCHAR(128) NULL'],
      ['referral_account_number', 'VARCHAR(128) NULL'],
      ['bot_account_number', 'VARCHAR(128) NULL']
    ];
    const [existingHouseColumns] = await this.pool.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bingo_house'"
    );
    const houseColumnNames = new Set(existingHouseColumns.map(row => row.COLUMN_NAME));
    for (const [name, definition] of houseColumns) {
      if (houseColumnNames.has(name)) continue;
      try {
        await this.pool.query(`ALTER TABLE bingo_house ADD COLUMN ${name} ${definition}`);
      } catch (err) {
        // Another instance may have added the column after the schema check.
        if (err.code !== 'ER_DUP_FIELDNAME') throw err;
      }
    }
    await this.pool.query(
      'ALTER TABLE bingo_rounds MODIFY winner_user_id VARCHAR(64) NULL'
    ).catch(() => {});
    await this.pool.query(
      'INSERT IGNORE INTO bingo_house (id, balance, bonus_balance, referral_balance, bot_balance, accounts_initialized) VALUES (1, 0.00, ?, ?, ?, 1)',
      [this.bonusAccountBalance, this.referralAccountBalance, this.botBalance]
    );
    await this.pool.query(
      'UPDATE bingo_house SET bonus_balance = ?, referral_balance = ?, bot_balance = ?, accounts_initialized = 1 WHERE id = 1 AND accounts_initialized = 0',
      [this.bonusAccountBalance, this.referralAccountBalance, this.botBalance]
    );
    const [houseRows] = await this.pool.query(
      'SELECT balance, bonus_balance, referral_balance, bot_balance, house_account_number, bonus_account_number, referral_account_number, bot_account_number FROM bingo_house WHERE id = 1'
    );
    this.houseBalance = Number(houseRows[0]?.balance || 0);
    this.bonusAccountBalance = Number(houseRows[0]?.bonus_balance || 0);
    this.referralAccountBalance = Number(houseRows[0]?.referral_balance || 0);
    this.botBalance = Number(houseRows[0]?.bot_balance || 0);
    this.systemAccountNumbers = {
      house: houseRows[0]?.house_account_number || '',
      bonus: houseRows[0]?.bonus_account_number || '',
      referral: houseRows[0]?.referral_account_number || '',
      bot: houseRows[0]?.bot_account_number || ''
    };

    const [users] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, created_at FROM bingo_users'
    );
    this.userCache.clear();
    for (const row of users) {
      this.userCache.set(row.id, this.sanitizeUser(row));
    }
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  async getCurrentRoundNumber() {
    if (!this.pool) return 0;
    const [rows] = await this.pool.query(
      "SELECT setting_value FROM bingo_app_settings WHERE setting_key = 'current_round_number'"
    );
    return rows.length ? Math.max(0, Number(rows[0].setting_value) || 0) : 0;
  }

  async setCurrentRoundNumber(roundNumber) {
    if (!this.pool) throw new Error('Database is not initialized.');
    const value = Math.max(0, Number(roundNumber) || 0);
    await this.pool.query(
      'INSERT INTO bingo_app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_at=VALUES(updated_at)',
      ['current_round_number', String(value), Date.now()]
    );
    return { ok: true, roundNumber: value };
  }

  async resetSystem() {
    if (!this.pool) throw new Error('Database is not initialized.');
    await this.pool.query('DELETE FROM bingo_sessions');
    await this.pool.query('DELETE FROM bingo_transactions');
    await this.pool.query('DELETE FROM bingo_rounds');
    await this.pool.query('DELETE FROM bingo_managed_bots');
    await this.pool.query('DELETE FROM bingo_ads');
    await this.pool.query('DELETE FROM bingo_users');
    await this.pool.query('DELETE FROM bingo_app_settings');
    await this.pool.query(
      'UPDATE bingo_house SET balance = 0, bonus_balance = 0, referral_balance = 0, bot_balance = 0, house_account_number = NULL, bonus_account_number = NULL, referral_account_number = NULL, bot_account_number = NULL WHERE id = 1'
    );
    this.houseBalance = 0;
    this.bonusAccountBalance = 0;
    this.referralAccountBalance = 0;
    this.botBalance = 0;
    this.systemAccountNumbers = { house: '', bonus: '', referral: '', bot: '' };
    this.userCache.clear();
    return { ok: true };
  }

  async getAppSettings() {
    const [rows] = await this.pool.query(
      "SELECT setting_value FROM bingo_app_settings WHERE setting_key = 'runtime'"
    );
    if (!rows.length) return null;
    return JSON.parse(rows[0].setting_value);
  }

  async saveAppSettings(settings) {
    await this.pool.query(
      `INSERT INTO bingo_app_settings (setting_key, setting_value, updated_at)
       VALUES ('runtime', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = VALUES(updated_at)`,
      [JSON.stringify(settings), Date.now()]
    );
  }

  getUserById(userId) {
    return this.userCache.get(userId) || null;
  }

  async createReferralCode() {
    let code;
    do {
      code = crypto.randomBytes(6).toString('hex');
      const [rows] = await this.pool.query('SELECT id FROM bingo_users WHERE referral_code = ?', [code]);
      if (!rows.length) return code;
    } while (true);
  }

  async getReferralInfo(userId) {
    let [rows] = await this.pool.query('SELECT referral_code FROM bingo_users WHERE id = ?', [userId]);
    if (!rows.length) return null;
    let referralCode = rows[0].referral_code;
    if (!referralCode) {
      referralCode = await this.createReferralCode();
      await this.pool.query('UPDATE bingo_users SET referral_code = ? WHERE id = ? AND referral_code IS NULL', [referralCode, userId]);
      [rows] = await this.pool.query('SELECT referral_code FROM bingo_users WHERE id = ?', [userId]);
      referralCode = rows[0].referral_code;
    }
    const [[counts]] = await this.pool.query(
      `SELECT COUNT(*) AS referral_count,
              SUM(CASE WHEN referral_rewarded_at IS NOT NULL THEN 1 ELSE 0 END) AS rewarded_count
       FROM bingo_users WHERE referred_by_user_id = ?`,
      [userId]
    );
    const [[earned]] = await this.pool.query(
      "SELECT COALESCE(SUM(amount), 0) AS total_earned FROM bingo_transactions WHERE type = 'REFERRAL_BONUS' AND user_id = ?",
      [userId]
    );
    return {
      referralCode,
      referralCount: Number(counts.referral_count || 0),
      rewardedCount: Number(counts.rewarded_count || 0),
      referralBonus: Number(this.referralBonus),
      totalBonusEarned: Number(Number(earned.total_earned || 0).toFixed(2))
    };
  }

  async issueToken(userId) {
    const token = crypto.randomUUID();
    await this.pool.query(
      'INSERT INTO bingo_sessions (token, user_id, created_at) VALUES (?, ?, ?)',
      [token, userId, Date.now()]
    );
    return token;
  }

  async getUserByToken(token) {
    if (!token) return null;
    const [rows] = await this.pool.query(
      `SELECT u.id, u.username, u.phone_number, u.telegram_id, u.suspended, u.balance, u.bonus_balance, u.referral_code, u.created_at
       FROM bingo_sessions s
       JOIN bingo_users u ON u.id = s.user_id
       WHERE s.token = ? AND u.suspended = 0`,
      [token]
    );
    if (!rows.length) return null;
    const sanitized = this.sanitizeUser(rows[0]);
    this.userCache.set(sanitized.id, sanitized);
    return sanitized;
  }

  async getUserByTelegramId(telegramId) {
    const tgId = String(telegramId || '').trim();
    if (!tgId) return null;
    const [rows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, created_at FROM bingo_users WHERE telegram_id = ?',
      [tgId]
    );
    if (!rows.length) return null;
    const sanitized = this.sanitizeUser(rows[0]);
    this.userCache.set(sanitized.id, sanitized);
    return sanitized;
  }

  async updateUsername(userId, username) {
    const cleanUsername = String(username || '').trim();
    if (cleanUsername.length < 2 || cleanUsername.length > 24) {
      return { ok: false, reason: 'Username must be between 2 and 24 characters.' };
    }
    if (!/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      return { ok: false, reason: 'Username can only contain letters, numbers, and underscores.' };
    }

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        'SELECT id FROM bingo_users WHERE id = ? FOR UPDATE',
        [userId]
      );
      if (!rows.length) {
        await conn.rollback();
        return { ok: false, reason: 'User not found.' };
      }

      const [duplicates] = await conn.query(
        'SELECT id FROM bingo_users WHERE username_lower = ? AND id <> ? LIMIT 1',
        [cleanUsername.toLowerCase(), userId]
      );
      if (duplicates.length) {
        await conn.rollback();
        return { ok: false, reason: 'Username is already taken.' };
      }

      await conn.query(
        'UPDATE bingo_users SET username = ?, username_lower = ? WHERE id = ?',
        [cleanUsername, cleanUsername.toLowerCase(), userId]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      if (error?.code === 'ER_DUP_ENTRY') {
        return { ok: false, reason: 'Username is already taken.' };
      }
      throw error;
    } finally {
      conn.release();
    }

    const [updatedRows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, created_at FROM bingo_users WHERE id = ?',
      [userId]
    );
    const user = this.sanitizeUser(updatedRows[0]);
    this.userCache.set(userId, user);
    return { ok: true, user };
  }

  async register(username, password) {
    const cleanUsername = String(username || '').trim();
    if (cleanUsername.length < 2 || cleanUsername.length > 24) {
      return { ok: false, reason: 'Username must be between 2 and 24 characters.' };
    }
    if (!password || String(password).length < 4) {
      return { ok: false, reason: 'Password must be at least 4 characters.' };
    }

    const key = cleanUsername.toLowerCase();
    const [existing] = await this.pool.query(
      'SELECT id FROM bingo_users WHERE username_lower = ?',
      [key]
    );
    if (existing.length > 0) {
      return { ok: false, reason: 'Username is already registered.' };
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordHash = this.hashPassword(password);
    const referralCode = await this.createReferralCode();
    const conn = await this.pool.getConnection();
    let grantedBonus = 0;
    try {
      await conn.beginTransaction();
      const [accountResult] = await conn.query(
        'UPDATE bingo_house SET bonus_balance = bonus_balance - ? WHERE id = 1 AND bonus_balance >= ?',
        [this.registerBonus, this.registerBonus]
      );
      grantedBonus = accountResult.affectedRows > 0 ? this.registerBonus : 0;

      await conn.query(
        'INSERT INTO bingo_users (id, username, username_lower, password_hash, balance, bonus_balance, referral_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, cleanUsername, key, passwordHash, this.initialBalance, grantedBonus, referralCode, now]
      );
      if (grantedBonus > 0) {
        await conn.query(
          'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), 'REGISTER_BONUS', 'COMPLETED', grantedBonus, id, `Registration bonus for ${cleanUsername}`, now]
        );
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    if (grantedBonus > 0) {
      this.bonusAccountBalance = Number((this.bonusAccountBalance - grantedBonus).toFixed(2));
    }
    const token = await this.issueToken(id);

    const user = this.sanitizeUser({
      id,
      username: cleanUsername,
      balance: this.initialBalance,
      bonus_balance: grantedBonus,
      referral_code: referralCode,
      created_at: now
    });
    this.userCache.set(id, user);

    return { ok: true, token, user };
  }

  async registerFromTelegram({ telegramId, phoneNumber, username, referralCode = null }) {
    const tgId = String(telegramId || '').trim();
    const phone = String(phoneNumber || '').trim();
    if (!tgId) return { ok: false, reason: 'Telegram ID is required.' };
    if (!phone) return { ok: false, reason: 'Phone number from Telegram contact is required.' };

    const existingTg = await this.getUserByTelegramId(tgId);
    if (existingTg) {
      if (existingTg.suspended) {
        return { ok: false, reason: 'This account has been suspended.' };
      }
      const token = await this.issueToken(existingTg.id);
      return { ok: true, alreadyRegistered: true, token, user: existingTg };
    }

    const [existingPhone] = await this.pool.query(
      'SELECT id FROM bingo_users WHERE phone_number = ?',
      [phone]
    );
    if (existingPhone.length > 0) {
      return { ok: false, reason: 'This phone number is already registered.' };
    }

    let baseName = String(username || '').trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 18);
    if (baseName.length < 2) {
      baseName = `tg_${tgId.slice(-6)}`;
    }
    let finalName = baseName;
    let suffix = 1;
    while (true) {
      const [rows] = await this.pool.query('SELECT id FROM bingo_users WHERE username_lower = ?', [
        finalName.toLowerCase()
      ]);
      if (rows.length === 0) break;
      finalName = `${baseName.slice(0, 18)}_${suffix++}`;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordHash = this.hashPassword(crypto.randomBytes(16).toString('hex'));
    const [referrers] = referralCode
      ? await this.pool.query('SELECT id FROM bingo_users WHERE referral_code = ?', [String(referralCode).trim()])
      : [[]];
    const referredByUserId = referrers[0]?.id && referrers[0].id !== id ? referrers[0].id : null;
    const newReferralCode = await this.createReferralCode();
    const conn = await this.pool.getConnection();
    let grantedBonus = 0;
    try {
      await conn.beginTransaction();
      const [accountResult] = await conn.query(
        'UPDATE bingo_house SET bonus_balance = bonus_balance - ? WHERE id = 1 AND bonus_balance >= ?',
        [this.registerBonus, this.registerBonus]
      );
      grantedBonus = accountResult.affectedRows > 0 ? this.registerBonus : 0;

      await conn.query(
        'INSERT INTO bingo_users (id, username, username_lower, phone_number, telegram_id, password_hash, balance, bonus_balance, referral_code, referred_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, finalName, finalName.toLowerCase(), phone, tgId, passwordHash, this.initialBalance, grantedBonus, newReferralCode, referredByUserId, now]
      );
      if (grantedBonus > 0) {
        await conn.query(
          'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), 'REGISTER_BONUS', 'COMPLETED', grantedBonus, id, `Registration bonus for ${finalName}`, now]
        );
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    if (grantedBonus > 0) {
      this.bonusAccountBalance = Number((this.bonusAccountBalance - grantedBonus).toFixed(2));
    }
    const token = await this.issueToken(id);

    const user = this.sanitizeUser({
      id,
      username: finalName,
      phone_number: phone,
      telegram_id: tgId,
      balance: this.initialBalance,
      bonus_balance: grantedBonus,
      referral_code: newReferralCode,
      created_at: now
    });
    this.userCache.set(id, user);

    return { ok: true, alreadyRegistered: false, token, user };
  }

  async login(username, password) {
    const key = String(username || '').trim().toLowerCase();
    const [rows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, password_hash, balance, bonus_balance, created_at FROM bingo_users WHERE username_lower = ?',
      [key]
    );
    if (!rows.length || Number(rows[0].suspended) || !this.verifyPassword(password, rows[0].password_hash)) {
      return { ok: false, reason: 'Invalid username or password.' };
    }

    const token = await this.issueToken(rows[0].id);
    const user = this.sanitizeUser(rows[0]);
    this.userCache.set(user.id, user);
    return { ok: true, token, user };
  }

  async deposit(userId, amount, meta = {}) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0 || num < this.minDeposit || num > 100000) {
      return {
        ok: false,
        reason: `Minimum deposit is ${Number(this.minDeposit).toFixed(2)} ETB; maximum is 100,000 ETB.`
      };
    }
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [userRows] = await conn.query(
        'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, referred_by_user_id, referral_rewarded_at, created_at FROM bingo_users WHERE id = ? FOR UPDATE',
        [userId]
      );
      if (!userRows.length) {
        await conn.rollback();
        return { ok: false, reason: 'User not found.' };
      }

      const userRow = userRows[0];
      const now = Date.now();
      const txId = crypto.randomUUID();
      await conn.query('UPDATE bingo_users SET balance = balance + ? WHERE id = ?', [num, userId]);
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, transaction_id, screenshot_ref, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [txId, 'DEPOSIT', 'APPROVED', num, userId, null, meta.screenshotRef ?? null, `${userRow.username} deposited ${num} ETB`, now]
      );

      let referralReward = null;
      let updatedReferrerCache = null;
      let referralDeducted = false;
      if (userRow.referred_by_user_id && !userRow.referral_rewarded_at) {
        const [referrerRows] = await conn.query(
          'SELECT id, username, telegram_id FROM bingo_users WHERE id = ? FOR UPDATE',
          [userRow.referred_by_user_id]
        );
        if (referrerRows.length && this.referralBonus > 0) {
          const referrer = referrerRows[0];
          const reward = Number(this.referralBonus);
          const [accountResult] = await conn.query(
            'UPDATE bingo_house SET referral_balance = referral_balance - ? WHERE id = 1 AND referral_balance >= ?',
            [reward, reward]
          );
          if (accountResult.affectedRows > 0) {
            referralDeducted = true;
            await conn.query('UPDATE bingo_users SET bonus_balance = bonus_balance + ? WHERE id = ?', [reward, referrer.id]);
            await conn.query(
              'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [crypto.randomUUID(), 'REFERRAL_BONUS', 'COMPLETED', reward, referrer.id, `Referral bonus: ${userRow.username} made their first deposit`, now]
            );
            const [updatedReferrerRows] = await conn.query(
              'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, created_at FROM bingo_users WHERE id = ?',
              [referrer.id]
            );
            updatedReferrerCache = this.sanitizeUser(updatedReferrerRows[0]);
            referralReward = { amount: reward, referrerUserId: referrer.id, referrerTelegramId: referrer.telegram_id };
            await conn.query('UPDATE bingo_users SET referral_rewarded_at = ? WHERE id = ?', [now, userId]);
          }
        }
      }

      const [updatedRows] = await conn.query(
        'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, referral_code, created_at FROM bingo_users WHERE id = ?',
        [userId]
      );
      await conn.commit();
      if (referralDeducted) {
        this.referralAccountBalance = Number(
          (this.referralAccountBalance - this.referralBonus).toFixed(2)
        );
      }
      const user = this.sanitizeUser(updatedRows[0]);
      this.userCache.set(userId, user);
      if (updatedReferrerCache) this.userCache.set(updatedReferrerCache.id, updatedReferrerCache);
      return {
        ok: true,
        transaction: { id: txId, type: 'DEPOSIT', status: 'APPROVED', amount: num, transactionId: null, time: now },
        balance: user.balance,
        bonusBalance: user.bonusBalance,
        totalBalance: user.totalBalance,
        referralReward
      };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  async withdraw(userId, amount, meta = {}) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0 || num < this.minWithdraw) {
      return {
        ok: false,
        reason: `Minimum withdrawal is ${Number(this.minWithdraw).toFixed(2)} ETB.`
      };
    }

    const [res] = await this.pool.query(
      'UPDATE bingo_users SET balance = balance - ? WHERE id = ? AND balance >= ?',
      [num, userId, num]
    );
    if (res.affectedRows === 0) {
      const [rows] = await this.pool.query('SELECT balance, bonus_balance FROM bingo_users WHERE id = ?', [userId]);
      if (!rows.length) return { ok: false, reason: 'User not found.' };
      const bal = Number(rows[0].balance);
      const bonus = Number(rows[0].bonus_balance);
      return {
        ok: false,
        reason: `Insufficient withdrawable balance (${bal.toFixed(2)} ETB). Bonus balance: ${bonus.toFixed(2)} ETB.`
      };
    }

    const [rows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, created_at FROM bingo_users WHERE id = ?',
      [userId]
    );
    const user = this.sanitizeUser(rows[0]);
    this.userCache.set(userId, user);

    const txId = crypto.randomUUID();
    const now = Date.now();
    const accNum = meta.accountNumber ? String(meta.accountNumber).trim() : null;
    const accName = meta.accountName ? String(meta.accountName).trim() : null;

    await this.pool.query(
      'INSERT INTO bingo_transactions (id, type, status, amount, user_id, account_number, account_name, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [txId, 'WITHDRAW', 'PENDING', -num, userId, accNum, accName, `Withdrawal request (${accName || user.username})`, now]
    );

    return {
      ok: true,
      transaction: {
        id: txId,
        type: 'WITHDRAW',
        status: 'PENDING',
        amount: -num,
        accountNumber: accNum,
        accountName: accName,
        time: now
      },
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: user.totalBalance
    };
  }

  async getUserTransactions(userId, limit = 15) {
    const [rows] = await this.pool.query(
      `SELECT id, type, status, amount, transaction_id AS transactionId, account_number AS accountNumber,
              account_name AS accountName, note, created_at AS time
       FROM bingo_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
      [userId, Number(limit)]
    );
    return rows.map((r) => ({ ...r, amount: Number(r.amount), time: Number(r.time) }));
  }

  async listWithdrawals(status = 'PENDING') {
    const hasFilter = status && status !== 'ALL';
    const [rows] = await this.pool.query(
      `SELECT t.id, t.type, t.status, t.amount, t.user_id AS userId, t.account_number AS accountNumber,
              t.account_name AS accountName, t.note, t.created_at AS time,
              u.username, u.phone_number AS phoneNumber, u.telegram_id AS telegramId
       FROM bingo_transactions t
       LEFT JOIN bingo_users u ON u.id = t.user_id
       WHERE t.type = 'WITHDRAW' ${hasFilter ? 'AND t.status = ?' : ''}
       ORDER BY t.created_at DESC
       LIMIT 100`,
      hasFilter ? [status] : []
    );
    return rows.map((r) => ({
      ...r,
      amount: Number(r.amount),
      amountAbs: Number(Math.abs(Number(r.amount)).toFixed(2)),
      time: Number(r.time)
    }));
  }

  async listAdminUsers(search = '', limit = 100) {
    const query = String(search || '').trim();
    const term = `%${query}%`;
    const [rows] = await this.pool.query(
      `SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance,
              referral_code, created_at
       FROM bingo_users
       ${query ? 'WHERE username LIKE ? OR phone_number LIKE ? OR telegram_id LIKE ?' : ''}
       ORDER BY created_at DESC
       LIMIT ?`,
      query ? [term, term, term, Number(limit)] : [Number(limit)]
    );
    return rows.map((row) => this.sanitizeUser(row));
  }

  async getAdminUser(userId) {
    const [rows] = await this.pool.query(
      `SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance,
              referral_code, created_at
       FROM bingo_users WHERE id = ?`,
      [userId]
    );
    if (!rows.length) return null;
    const user = this.sanitizeUser(rows[0]);
    this.userCache.set(user.id, user);
    return user;
  }

  async setUserSuspended(userId, suspended) {
    const [result] = await this.pool.query(
      'UPDATE bingo_users SET suspended = ? WHERE id = ?',
      [suspended ? 1 : 0, userId]
    );
    if (!result.affectedRows) return { ok: false, reason: 'User not found.' };
    const user = await this.getAdminUser(userId);
    return { ok: true, user };
  }

  async deleteUser(userId) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        'SELECT id FROM bingo_users WHERE id = ? FOR UPDATE',
        [userId]
      );
      if (!rows.length) {
        await conn.rollback();
        return { ok: false, reason: 'User not found.' };
      }

      await conn.query('DELETE FROM bingo_sessions WHERE user_id = ?', [userId]);
      await conn.query('DELETE FROM bingo_transactions WHERE user_id = ?', [userId]);
      await conn.query('DELETE FROM bingo_rounds WHERE winner_user_id = ?', [userId]);
      await conn.query(
        'UPDATE bingo_users SET referred_by_user_id = NULL WHERE referred_by_user_id = ?',
        [userId]
      );
      await conn.query('DELETE FROM bingo_users WHERE id = ?', [userId]);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    this.userCache.delete(userId);
    return { ok: true, deletedUserId: userId };
  }

  async adjustUserBalances(userId, { cashDelta = 0, bonusDelta = 0, reason = '' } = {}) {
    const cashChange = Number(cashDelta);
    const bonusChange = Number(bonusDelta);
    const note = String(reason || '').trim().slice(0, 180);
    if (!Number.isFinite(cashChange) || !Number.isFinite(bonusChange) ||
        (cashChange === 0 && bonusChange === 0)) {
      return { ok: false, reason: 'Enter a non-zero valid cash or bonus adjustment.' };
    }
    if (!note) return { ok: false, reason: 'An audit reason is required for balance adjustments.' };

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        'SELECT balance, bonus_balance FROM bingo_users WHERE id = ? FOR UPDATE',
        [userId]
      );
      if (!rows.length) {
        await conn.rollback();
        return { ok: false, reason: 'User not found.' };
      }
      const cashBalance = Number(rows[0].balance);
      const bonusBalance = Number(rows[0].bonus_balance);
      if (cashBalance + cashChange < 0 || bonusBalance + bonusChange < 0) {
        await conn.rollback();
        return { ok: false, reason: 'An adjustment cannot make a balance negative.' };
      }
      await conn.query(
        'UPDATE bingo_users SET balance = balance + ?, bonus_balance = bonus_balance + ? WHERE id = ?',
        [cashChange, bonusChange, userId]
      );
      for (const [amount, wallet] of [[cashChange, 'Cash'], [bonusChange, 'Bonus']]) {
        if (amount === 0) continue;
        await conn.query(
          'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), 'ADMIN_ADJUSTMENT', 'COMPLETED', amount, userId, `${wallet} adjustment: ${note}`, Date.now()]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    return { ok: true, user: await this.getAdminUser(userId) };
  }

  async listAdminTransactions({ type = 'ALL', limit = 200 } = {}) {
    const [rows] = await this.pool.query(
      `SELECT t.id, t.type, t.status, t.amount, t.user_id AS userId,
              t.transaction_id AS transactionId, t.screenshot_ref AS screenshotRef,
              t.account_number AS accountNumber, t.account_name AS accountName,
              t.note, t.created_at AS time, u.username
       FROM bingo_transactions t
       LEFT JOIN bingo_users u ON u.id = t.user_id
       ${type === 'ALL' ? '' : 'WHERE t.type = ?'}
       ORDER BY t.created_at DESC
       LIMIT ?`,
      type === 'ALL' ? [Number(limit)] : [type, Number(limit)]
    );
    return rows.map((row) => ({ ...row, amount: Number(row.amount), time: Number(row.time) }));
  }

  async listAdminWinners(limit = 100) {
    const [rows] = await this.pool.query(
      `SELECT t.id, t.user_id AS userId, t.amount, t.note, t.created_at AS time, u.username
       FROM bingo_transactions t
       LEFT JOIN bingo_users u ON u.id = t.user_id
       WHERE t.type = 'WINNER_PAYOUT'
       ORDER BY t.created_at DESC
       LIMIT ?`,
      [Number(limit)]
    );
    return rows.map((row) => {
      const match = String(row.note || '').match(/Round #(\d+)/);
      return {
        ...row,
        amount: Number(row.amount),
        time: Number(row.time),
        roundNumber: match ? Number(match[1]) : null,
        username: row.username || 'Unknown'
      };
    });
  }

  async recordRoundResult({ roundNumber, winner = null, pot = null, drawnCount = 0, finishReason = null }) {
    const time = Date.now();
    await this.setCurrentRoundNumber(roundNumber);
    let winnerId = winner ? String(winner.playerId || '') : '';
    let storedWinnerId = winnerId;
    if (winnerId.startsWith('managed-')) {
      const [managedRows] = await this.pool.query(
        'SELECT id FROM bingo_managed_bots WHERE id = ?',
        [winnerId]
      );
      if (!managedRows.length) storedWinnerId = null;
      winnerId = storedWinnerId;
    } else if (winnerId) {
      const [userRows] = await this.pool.query(
        'SELECT id FROM bingo_users WHERE id = ?',
        [winnerId]
      );
      if (!userRows.length) storedWinnerId = null;
    }
    if (storedWinnerId && storedWinnerId.length > 64) storedWinnerId = null;
    await this.pool.query(
      `INSERT INTO bingo_rounds
       (id, round_number, result, winner_user_id, card_id, prize, total_income, house_cut, drawn_count, finish_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        roundNumber,
        winner ? 'WINNER' : 'NO_WINNER',
        storedWinnerId || null,
        winner ? winner.cardId : null,
        winner ? winner.prize : 0,
        pot ? pot.totalIncome : 0,
        pot ? pot.houseCut : 0,
        drawnCount,
        finishReason,
        time
      ]
    );
    return { ok: true };
  }

  async listAdminRounds(limit = 100) {
    const [rows] = await this.pool.query(
      `SELECT r.id, r.round_number AS roundNumber, r.result,
              r.winner_user_id AS winnerId,
              COALESCE(u.username, mb.name) AS winnerName,
              r.card_id AS cardId, r.prize, r.total_income AS totalIncome,
              r.house_cut AS houseCut, r.drawn_count AS drawnCount,
              r.finish_reason AS finishReason, r.created_at AS time
       FROM bingo_rounds r
       LEFT JOIN bingo_users u ON u.id = r.winner_user_id
       LEFT JOIN bingo_managed_bots mb ON mb.id = r.winner_user_id
       ORDER BY r.created_at DESC
       LIMIT ?`,
      [Number(limit)]
    );
    return rows.map((row) => ({
      ...row,
      prize: Number(row.prize),
      totalIncome: Number(row.totalIncome),
      houseCut: Number(row.houseCut),
      drawnCount: Number(row.drawnCount),
      time: Number(row.time),
      winnerName: row.winnerName || null
    }));
  }

  async getAverageRoundDrawnCount() {
    const [rows] = await this.pool.query(
      'SELECT AVG(drawn_count) AS averageDrawnCount FROM bingo_rounds'
    );
    const average = rows[0]?.averageDrawnCount;
    return average === null || average === undefined ? null : Number(average);
  }

  async getAdminStats() {
    const [[stats]] = await this.pool.query(
      `SELECT (SELECT COUNT(*) FROM bingo_users) AS user_count,
              (SELECT COUNT(*) FROM bingo_rounds) AS round_count,
              COUNT(*) AS transaction_count,
              SUM(type = 'WINNER_PAYOUT') AS winner_count,
              SUM(CASE WHEN type = 'DEPOSIT' THEN amount ELSE 0 END) AS total_deposits,
              SUM(CASE WHEN type = 'WITHDRAW' THEN -amount ELSE 0 END) AS total_withdrawals,
              SUM(CASE WHEN type = 'WINNER_PAYOUT' THEN amount ELSE 0 END) AS total_payouts
       FROM bingo_transactions`
    );
    return {
      userCount: Number(stats.user_count || 0),
      roundCount: Number(stats.round_count || 0),
      transactionCount: Number(stats.transaction_count || 0),
      winnerCount: Number(stats.winner_count || 0),
      totalDeposits: Number(Number(stats.total_deposits || 0).toFixed(2)),
      totalWithdrawals: Number(Number(stats.total_withdrawals || 0).toFixed(2)),
      totalPayouts: Number(Number(stats.total_payouts || 0).toFixed(2)),
      houseBalance: Number(this.houseBalance.toFixed(2)),
      bonusAccountBalance: Number(this.bonusAccountBalance.toFixed(2)),
      referralAccountBalance: Number(this.referralAccountBalance.toFixed(2)),
      botBalance: Number(this.botBalance.toFixed(2))
    };
  }

  async getAdminAnalytics() {
    const stats = await this.getAdminStats();
    const [[analytics]] = await this.pool.query(
      `SELECT
        SUM(CASE WHEN type = 'REGISTER_BONUS' THEN amount ELSE 0 END) AS bonus_spent,
        SUM(CASE WHEN type = 'REFERRAL_BONUS' THEN amount ELSE 0 END) AS referral_spent,
        SUM(CASE WHEN type = 'HOUSE_FEE' THEN amount ELSE 0 END) AS house_commission,
        SUM(CASE WHEN type = 'BOT_ENTRY_FEE' THEN -amount ELSE 0 END) AS bot_entry_fees,
        SUM(CASE WHEN type = 'BOT_WIN_PAYOUT' THEN amount ELSE 0 END) AS bot_prize_payouts,
        SUM(CASE WHEN type = 'EXTERNAL_ACCOUNT_DEPOSIT' THEN amount ELSE 0 END) AS external_deposits
       FROM bingo_transactions`
    );
    const bonusSpent = Number(Number(analytics.bonus_spent || 0).toFixed(2));
    const referralSpent = Number(Number(analytics.referral_spent || 0).toFixed(2));
    const houseCommission = Number(Number(analytics.house_commission || 0).toFixed(2));
    const netProfit = Number((houseCommission - bonusSpent - referralSpent).toFixed(2));
    return {
      ...stats,
      totalBonusSpent: bonusSpent,
      totalReferralSpent: referralSpent,
      totalHouseCommission: houseCommission,
      totalBotEntryFees: Number(Number(analytics.bot_entry_fees || 0).toFixed(2)),
      totalBotPrizePayouts: Number(Number(analytics.bot_prize_payouts || 0).toFixed(2)),
      totalExternalDeposits: Number(Number(analytics.external_deposits || 0).toFixed(2)),
      netProfit,
      profitStatus: netProfit >= 0 ? 'Profit' : 'Loss',
      accounts: {
        house: { balance: this.houseBalance, accountNumber: this.systemAccountNumbers.house },
        bonus: { balance: this.bonusAccountBalance, accountNumber: this.systemAccountNumbers.bonus },
        referral: { balance: this.referralAccountBalance, accountNumber: this.systemAccountNumbers.referral },
        bot: { balance: this.botBalance, accountNumber: this.systemAccountNumbers.bot }
      }
    };
  }

  async saveSystemAccountNumbers(numbers = {}) {
    const allowed = ['house', 'bonus', 'referral', 'bot'];
    const values = { ...this.systemAccountNumbers };
    for (const type of allowed) {
      if (!Object.hasOwn(numbers, type)) continue;
      const value = String(numbers[type] || '').trim();
      if (value.length > 128) {
        return { ok: false, reason: `${type} account number is too long.` };
      }
      values[type] = value;
    }
    await this.pool.query(
      `UPDATE bingo_house SET
        house_account_number = ?, bonus_account_number = ?,
        referral_account_number = ?, bot_account_number = ?
       WHERE id = 1`,
      [values.house, values.bonus, values.referral, values.bot]
    );
    this.systemAccountNumbers = values;
    return { ok: true, accounts: (await this.getAdminAnalytics()).accounts };
  }

  async transferSystemBalance(fromType, toType, amount) {
    const columns = {
      house: 'balance',
      bonus: 'bonus_balance',
      referral: 'referral_balance',
      bot: 'bot_balance'
    };
    if (!columns[fromType] || !columns[toType] || fromType === toType) {
      return { ok: false, reason: 'Choose two different valid accounts.' };
    }

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      return { ok: false, reason: 'Transfer amount must be greater than zero.' };
    }
    const source = columns[fromType];
    const target = columns[toType];
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [result] = await conn.query(
        `UPDATE bingo_house SET ${source} = ${source} - ?, ${target} = ${target} + ?
         WHERE id = 1 AND ${source} >= ?`,
        [value, value, value]
      );
      if (result.affectedRows === 0) {
        await conn.rollback();
        return { ok: false, reason: `Insufficient ${fromType} account balance.` };
      }
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'SYSTEM_TRANSFER', 'COMPLETED', value, null, `Transfer from ${fromType} account to ${toType} account`, Date.now()]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    const [rows] = await this.pool.query(
      'SELECT balance, bonus_balance, referral_balance, bot_balance FROM bingo_house WHERE id = 1'
    );
    this.houseBalance = Number(rows[0]?.balance || 0);
    this.bonusAccountBalance = Number(rows[0]?.bonus_balance || 0);
    this.referralAccountBalance = Number(rows[0]?.referral_balance || 0);
    this.botBalance = Number(rows[0]?.bot_balance || 0);
    return { ok: true, accounts: (await this.getAdminAnalytics()).accounts };
  }

  async depositSystemAccount(toType, amount, externalAccountNumber) {
    const columns = {
      house: 'balance',
      bonus: 'bonus_balance',
      referral: 'referral_balance',
      bot: 'bot_balance'
    };
    if (!columns[toType]) {
      return { ok: false, reason: 'Choose a valid destination account.' };
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      return { ok: false, reason: 'Deposit amount must be greater than zero.' };
    }
    const sourceAccount = String(externalAccountNumber || '').trim();
    if (!sourceAccount || sourceAccount.length > 128) {
      return { ok: false, reason: 'A valid external account number is required.' };
    }

    const target = columns[toType];
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE bingo_house SET ${target} = ${target} + ? WHERE id = 1`,
        [value]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, account_number, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          crypto.randomUUID(),
          'EXTERNAL_ACCOUNT_DEPOSIT',
          'COMPLETED',
          value,
          null,
          sourceAccount,
          `External account ${sourceAccount} deposited to ${toType} account`,
          Date.now()
        ]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    const [rows] = await this.pool.query(
      'SELECT balance, bonus_balance, referral_balance, bot_balance FROM bingo_house WHERE id = 1'
    );
    this.houseBalance = Number(rows[0]?.balance || 0);
    this.bonusAccountBalance = Number(rows[0]?.bonus_balance || 0);
    this.referralAccountBalance = Number(rows[0]?.referral_balance || 0);
    this.botBalance = Number(rows[0]?.bot_balance || 0);
    return { ok: true, accounts: (await this.getAdminAnalytics()).accounts };
  }

  async approveWithdrawal(txId) {
    const [res] = await this.pool.query(
      "UPDATE bingo_transactions SET status = 'APPROVED' WHERE id = ? AND type = 'WITHDRAW' AND status = 'PENDING'",
      [txId]
    );
    if (res.affectedRows === 0) {
      return { ok: false, reason: 'Pending withdrawal transaction not found.' };
    }
    const [rows] = await this.pool.query(
      `SELECT t.id, t.type, t.status, t.amount, t.user_id AS userId, t.account_number AS accountNumber,
              t.account_name AS accountName, u.username, u.telegram_id AS telegramId
       FROM bingo_transactions t
       LEFT JOIN bingo_users u ON u.id = t.user_id
       WHERE t.id = ?`,
      [txId]
    );
    const tx = rows[0];
    return {
      ok: true,
      transaction: { ...tx, amountAbs: Number(Math.abs(Number(tx.amount)).toFixed(2)) }
    };
  }

  async rejectWithdrawal(txId, reason = 'Rejected by admin') {
    const conn = await this.pool.getConnection();
    let tx;
    let refundAmount = 0;

    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        "SELECT id, user_id, amount, status, account_number, account_name FROM bingo_transactions WHERE id = ? AND type = 'WITHDRAW' FOR UPDATE",
        [txId]
      );
      if (!rows.length) {
        await conn.rollback();
        return { ok: false, reason: 'Withdrawal transaction not found.' };
      }
      tx = rows[0];
      if (tx.status !== 'PENDING') {
        await conn.rollback();
        return { ok: false, reason: `Withdrawal is already ${tx.status}.` };
      }

      refundAmount = Number(Math.abs(Number(tx.amount)).toFixed(2));
      await conn.query("UPDATE bingo_transactions SET status = 'REJECTED' WHERE id = ?", [txId]);
      if (tx.user_id) {
        await conn.query('UPDATE bingo_users SET balance = balance + ? WHERE id = ?', [refundAmount, tx.user_id]);
        await conn.query(
          'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), 'REFUND', 'COMPLETED', refundAmount, tx.user_id, `Withdrawal rejected & refunded: ${reason}`, Date.now()]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    if (tx.user_id) {
      const [uRows] = await this.pool.query(
        'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, created_at FROM bingo_users WHERE id = ?',
        [tx.user_id]
      );
      if (uRows.length) this.userCache.set(tx.user_id, this.sanitizeUser(uRows[0]));
    }

    const u = tx.user_id ? this.userCache.get(tx.user_id) : null;
    return {
      ok: true,
      transaction: {
        id: tx.id,
        status: 'REJECTED',
        amountAbs: refundAmount,
        userId: tx.user_id,
        username: u ? u.username : 'Unknown',
        telegramId: u ? u.telegramId : null
      }
    };
  }

  async chargeEntryFee(userId, amount, roundNumber) {
    const conn = await this.pool.getConnection();
    let bonusUsed = 0;
    let realUsed = 0;

    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        'SELECT balance, bonus_balance FROM bingo_users WHERE id = ? FOR UPDATE',
        [userId]
      );
      if (!rows.length) {
        await conn.rollback();
        return { ok: false, reason: 'User not found.' };
      }

      const realBal = Number(rows[0].balance);
      const bonusBal = Number(rows[0].bonus_balance);
      const total = Number((realBal + bonusBal).toFixed(2));

      if (total < amount) {
        await conn.rollback();
        return {
          ok: false,
          reason: `Insufficient balance (${total.toFixed(2)} ETB). Need ${amount} ETB to join.`
        };
      }

      bonusUsed = Number(Math.min(bonusBal, amount).toFixed(2));
      realUsed = Number((amount - bonusUsed).toFixed(2));

      await conn.query(
        'UPDATE bingo_users SET bonus_balance = bonus_balance - ?, balance = balance - ? WHERE id = ?',
        [bonusUsed, realUsed, userId]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'ENTRY_FEE', 'COMPLETED', -amount, userId, `Round #${roundNumber} entry (${bonusUsed} bonus, ${realUsed} real)`, Date.now()]
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const [uRows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, created_at FROM bingo_users WHERE id = ?',
      [userId]
    );
    const user = this.sanitizeUser(uRows[0]);
    this.userCache.set(userId, user);

    return {
      ok: true,
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: user.totalBalance,
      bonusUsed,
      realUsed
    };
  }

  async chargeBotEntryFee(amount, roundNumber) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0 || this.botBalance < num) {
      return { ok: false, reason: 'Bot account balance is insufficient.' };
    }

    this.botBalance = Number((this.botBalance - num).toFixed(2));
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [accountResult] = await conn.query(
        'UPDATE bingo_house SET bot_balance = bot_balance - ? WHERE id = 1 AND bot_balance >= ?',
        [num, num]
      );
      if (accountResult.affectedRows === 0) {
        await conn.rollback();
        this.botBalance = Number((this.botBalance + num).toFixed(2));
        return { ok: false, reason: 'Bot account balance is insufficient.' };
      }
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'BOT_ENTRY_FEE', 'COMPLETED', -num, null, `Round #${roundNumber} bot entry fee`, Date.now()]
      );
      await conn.commit();
      return { ok: true, botBalance: this.botBalance };
    } catch (error) {
      await conn.rollback();
      this.botBalance = Number((this.botBalance + num).toFixed(2));
      throw error;
    } finally {
      conn.release();
    }
  }

  async refundEntryFee(userId, amount, roundNumber, split = null) {
    const bonusRefund = split ? Number(split.bonusUsed || 0) : 0;
    const realRefund = split ? Number(split.realUsed || 0) : Number(amount);

    const [res] = await this.pool.query(
      'UPDATE bingo_users SET bonus_balance = bonus_balance + ?, balance = balance + ? WHERE id = ?',
      [bonusRefund, realRefund, userId]
    );
    if (res.affectedRows === 0) return { ok: false, reason: 'User not found.' };

    const [rows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, created_at FROM bingo_users WHERE id = ?',
      [userId]
    );
    const user = this.sanitizeUser(rows[0]);
    this.userCache.set(userId, user);

    await this.pool.query(
      'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), 'REFUND', 'COMPLETED', bonusRefund + realRefund, userId, `Round #${roundNumber} entry fee refunded`, Date.now()]
    );

    return { ok: true, balance: user.balance, bonusBalance: user.bonusBalance, totalBalance: user.totalBalance };
  }

  async payoutWinner(userId, winnerAmount, houseCut, roundNumber) {
    const winVal = Number(winnerAmount.toFixed(2));
    const houseVal = Number(houseCut.toFixed(2));
    const conn = await this.pool.getConnection();

    try {
      await conn.beginTransaction();
      await conn.query('UPDATE bingo_users SET balance = balance + ? WHERE id = ?', [winVal, userId]);
      await conn.query('UPDATE bingo_house SET balance = balance + ? WHERE id = 1', [houseVal]);

      const now = Date.now();
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'WINNER_PAYOUT', 'COMPLETED', winVal, userId, `Round #${roundNumber} prize (90% of pot)`, now]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'HOUSE_FEE', 'COMPLETED', houseVal, null, `Round #${roundNumber} house fee (10%)`, now]
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const [uRows] = await this.pool.query(
      'SELECT id, username, phone_number, telegram_id, suspended, balance, bonus_balance, created_at FROM bingo_users WHERE id = ?',
      [userId]
    );
    if (uRows.length) {
      this.userCache.set(userId, this.sanitizeUser(uRows[0]));
    }
    const [hRows] = await this.pool.query('SELECT balance FROM bingo_house WHERE id = 1');
    this.houseBalance = Number(hRows[0]?.balance || this.houseBalance + houseVal);

    return {
      ok: true,
      winnerBalance: this.userCache.get(userId)?.balance ?? 0,
      houseBalance: this.houseBalance
    };
  }

  async recordBotWinner(winnerAmount, houseCut, roundNumber) {
    const winVal = Number(winnerAmount.toFixed(2));
    const houseVal = Number(houseCut.toFixed(2));
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        'UPDATE bingo_house SET balance = balance + ?, bot_balance = bot_balance + ? WHERE id = 1',
        [houseVal, winVal]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'BOT_WIN_PAYOUT', 'COMPLETED', winVal, null, `Round #${roundNumber} bot prize`, Date.now()]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'HOUSE_FEE', 'COMPLETED', houseVal, null, `Round #${roundNumber} bot house fee`, Date.now()]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    const [hRows] = await this.pool.query('SELECT balance, bot_balance FROM bingo_house WHERE id = 1');
    this.houseBalance = Number(hRows[0]?.balance || 0);
    this.botBalance = Number(hRows[0]?.bot_balance || 0);
    return { ok: true, botBalance: this.botBalance, houseBalance: this.houseBalance };
  }

  async listManagedBots() {
    if (!this.pool) return [];
    const [rows] = await this.pool.query(
      'SELECT id, name, bot_type, balance, win_chance, enabled, created_at, updated_at FROM bingo_managed_bots ORDER BY created_at'
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.bot_type,
      balance: Number(row.balance),
      winChance: Number(row.win_chance),
      enabled: Boolean(row.enabled),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }));
  }

  async createManagedBot({ name, type = 'visible', balance = 0, winChance = 100, enabled = true }) {
    const cleanName = String(name || '').trim().slice(0, 24);
    if (cleanName.length < 2) return { ok: false, reason: 'Bot name must be at least 2 characters.' };
    if (!['visible', 'hidden'].includes(type)) return { ok: false, reason: 'Invalid bot type.' };
    const now = Date.now();
    const initialBalance = Math.max(0, Number(balance) || 0);
    if (type === 'visible' && initialBalance > 0) {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        const [houseRows] = await conn.query('SELECT balance FROM bingo_house WHERE id = 1 FOR UPDATE');
        if (Number(houseRows[0]?.balance || 0) < initialBalance) {
          await conn.rollback();
          return { ok: false, reason: `Insufficient house balance. Available ${Number(houseRows[0]?.balance || 0).toFixed(2)} ETB.` };
        }
        await conn.query('UPDATE bingo_house SET balance = balance - ? WHERE id = 1', [initialBalance]);
        await conn.query(
          'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [crypto.randomUUID(), 'BOT_ACCOUNT_FUNDING', 'COMPLETED', -initialBalance, null, `${cleanName} initial bot account funding`, now]
        );
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
    }
    const bot = {
      id: `managed-${crypto.randomUUID()}`,
      name: cleanName,
      type,
      balance: initialBalance,
      winChance: Math.max(0, Math.min(100, Number(winChance) || 0)),
      enabled: Boolean(enabled),
      createdAt: now,
      updatedAt: now
    };
    await this.pool.query(
      'INSERT INTO bingo_managed_bots (id, name, bot_type, balance, win_chance, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [bot.id, bot.name, bot.type, bot.balance, bot.winChance, bot.enabled ? 1 : 0, now, now]
    );
    if (type === 'visible') {
      const [houseRows] = await this.pool.query('SELECT balance FROM bingo_house WHERE id = 1');
      this.houseBalance = Number(houseRows[0]?.balance || 0);
    }
    return { ok: true, bot };
  }

  async updateManagedBot(botId, updates = {}) {
    const [rows] = await this.pool.query('SELECT * FROM bingo_managed_bots WHERE id = ?', [botId]);
    if (!rows.length) return { ok: false, reason: 'Bot not found.' };
    const current = rows[0];
    const bot = {
      id: current.id,
      name: updates.name !== undefined ? String(updates.name).trim().slice(0, 24) : current.name,
      type: updates.type !== undefined ? updates.type : current.bot_type,
      balance: Number(current.balance),
      winChance: updates.winChance !== undefined ? Math.max(0, Math.min(100, Number(updates.winChance) || 0)) : Number(current.win_chance),
      enabled: updates.enabled !== undefined ? Boolean(updates.enabled) : Boolean(current.enabled),
      createdAt: Number(current.created_at),
      updatedAt: Date.now()
    };
    if (bot.name.length < 2) return { ok: false, reason: 'Bot name must be at least 2 characters.' };
    if (!['visible', 'hidden'].includes(bot.type)) return { ok: false, reason: 'Invalid bot type.' };
    await this.pool.query(
      'UPDATE bingo_managed_bots SET name = ?, bot_type = ?, win_chance = ?, enabled = ?, updated_at = ? WHERE id = ?',
      [bot.name, bot.type, bot.winChance, bot.enabled ? 1 : 0, bot.updatedAt, bot.id]
    );
    return { ok: true, bot };
  }

  async deleteManagedBot(botId) {
    const [result] = await this.pool.query('DELETE FROM bingo_managed_bots WHERE id = ?', [botId]);
    if (!result.affectedRows) return { ok: false, reason: 'Bot not found.' };
    return { ok: true };
  }

  async listAds() {
    if (!this.pool) return [];
    const [rows] = await this.pool.query(
      'SELECT id, name, placement, title, message, image_url, action_url, starts_at, ends_at, enabled, created_at, updated_at FROM bingo_ads ORDER BY created_at DESC'
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      placement: row.placement,
      title: row.title,
      message: row.message,
      imageUrl: row.image_url || '',
      actionUrl: row.action_url || '',
      startsAt: row.starts_at == null ? null : Number(row.starts_at),
      endsAt: row.ends_at == null ? null : Number(row.ends_at),
      enabled: Boolean(row.enabled),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }));
  }

  async createAd(ad = {}) {
    const name = String(ad.name || '').trim().slice(0, 80);
    const title = String(ad.title || '').trim().slice(0, 120);
    const message = String(ad.message || '').trim().slice(0, 1000);
    if (name.length < 2 || title.length < 1 || message.length < 1) {
      return { ok: false, reason: 'Name, title, and message are required.' };
    }
    if (!['banner', 'popup'].includes(ad.placement)) {
      return { ok: false, reason: 'Invalid ad placement.' };
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    await this.pool.query(
      'INSERT INTO bingo_ads (id, name, placement, title, message, image_url, action_url, starts_at, ends_at, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        id,
        name,
        ad.placement,
        title,
        message,
        String(ad.imageUrl || '').trim().slice(0, 1000),
        String(ad.actionUrl || '').trim().slice(0, 1000),
        ad.startsAt ? Number(ad.startsAt) : null,
        ad.endsAt ? Number(ad.endsAt) : null,
        ad.enabled ? 1 : 0,
        now,
        now
      ]
    );
    return { ok: true, ad: { id, name, placement: ad.placement, title, message, imageUrl: ad.imageUrl || '', actionUrl: ad.actionUrl || '', startsAt: ad.startsAt || null, endsAt: ad.endsAt || null, enabled: Boolean(ad.enabled), createdAt: now, updatedAt: now } };
  }

  async updateAd(id, updates = {}) {
    const [rows] = await this.pool.query('SELECT * FROM bingo_ads WHERE id = ?', [id]);
    if (!rows.length) return { ok: false, reason: 'Ad not found.' };
    const current = rows[0];
    const ad = {
      name: updates.name !== undefined ? String(updates.name).trim().slice(0, 80) : current.name,
      placement: updates.placement !== undefined ? updates.placement : current.placement,
      title: updates.title !== undefined ? String(updates.title).trim().slice(0, 120) : current.title,
      message: updates.message !== undefined ? String(updates.message).trim().slice(0, 1000) : current.message,
      imageUrl: updates.imageUrl !== undefined ? String(updates.imageUrl).trim().slice(0, 1000) : (current.image_url || ''),
      actionUrl: updates.actionUrl !== undefined ? String(updates.actionUrl).trim().slice(0, 1000) : (current.action_url || ''),
      startsAt: updates.startsAt !== undefined ? (updates.startsAt ? Number(updates.startsAt) : null) : (current.starts_at == null ? null : Number(current.starts_at)),
      endsAt: updates.endsAt !== undefined ? (updates.endsAt ? Number(updates.endsAt) : null) : (current.ends_at == null ? null : Number(current.ends_at)),
      enabled: updates.enabled !== undefined ? Boolean(updates.enabled) : Boolean(current.enabled)
    };
    if (!['banner', 'popup'].includes(ad.placement)) return { ok: false, reason: 'Invalid ad placement.' };
    const now = Date.now();
    await this.pool.query(
      'UPDATE bingo_ads SET name=?, placement=?, title=?, message=?, image_url=?, action_url=?, starts_at=?, ends_at=?, enabled=?, updated_at=? WHERE id=?',
      [ad.name, ad.placement, ad.title, ad.message, ad.imageUrl, ad.actionUrl, ad.startsAt, ad.endsAt, ad.enabled ? 1 : 0, now, id]
    );
    return { ok: true, ad: { id, ...ad, enabled: ad.enabled, createdAt: Number(current.created_at), updatedAt: now } };
  }

  async deleteAd(id) {
    const [result] = await this.pool.query('DELETE FROM bingo_ads WHERE id = ?', [id]);
    if (!result.affectedRows) return { ok: false, reason: 'Ad not found.' };
    return { ok: true };
  }

  async adjustManagedBotBalance(botId, amount, reason = '') {
    const [rows] = await this.pool.query(
      'SELECT id, name, bot_type, balance, win_chance, enabled, created_at, updated_at FROM bingo_managed_bots WHERE id = ?',
      [botId]
    );
    if (!rows.length) return { ok: false, reason: 'Bot not found.' };
    if (rows[0].bot_type !== 'visible') return { ok: false, reason: 'Only visible bots have a separate player account.' };
    const delta = Number(amount);
    if (!Number.isFinite(delta) || delta === 0) return { ok: false, reason: 'Adjustment amount must be non-zero.' };
    const nextBalance = Number((Number(rows[0].balance) + delta).toFixed(2));
    if (nextBalance < 0) return { ok: false, reason: 'Adjustment cannot make bot balance negative.' };
    const now = Date.now();
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      if (delta > 0) {
        const [houseRows] = await conn.query('SELECT balance FROM bingo_house WHERE id = 1 FOR UPDATE');
        if (Number(houseRows[0]?.balance || 0) < delta) {
          await conn.rollback();
          return { ok: false, reason: `Insufficient house balance. Available ${Number(houseRows[0]?.balance || 0).toFixed(2)} ETB.` };
        }
        await conn.query('UPDATE bingo_house SET balance = balance - ? WHERE id = 1', [delta]);
      } else {
        await conn.query('UPDATE bingo_house SET balance = balance + ? WHERE id = 1', [-delta]);
      }
      await conn.query('UPDATE bingo_managed_bots SET balance = ?, updated_at = ? WHERE id = ?', [nextBalance, now, botId]);
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'BOT_ACCOUNT_TRANSFER', 'COMPLETED', delta > 0 ? -delta : delta, null, reason || `Managed bot ${rows[0].name} balance adjustment`, now]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    const [houseRows] = await this.pool.query('SELECT balance FROM bingo_house WHERE id = 1');
    this.houseBalance = Number(houseRows[0]?.balance || 0);
    return {
      ok: true,
      bot: {
        id: rows[0].id,
        name: rows[0].name,
        type: rows[0].bot_type,
        balance: nextBalance,
        winChance: Number(rows[0].win_chance),
        enabled: Boolean(rows[0].enabled),
        createdAt: Number(rows[0].created_at),
        updatedAt: now
      }
    };
  }

  async chargeManagedBotEntryFee(botId, amount, roundNumber) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT bot_type, balance FROM bingo_managed_bots WHERE id = ? FOR UPDATE', [botId]);
      if (!rows.length) throw new Error('Bot not found.');
      if (rows[0].bot_type !== 'visible') {
        await conn.commit();
        return { ok: true, skipped: true };
      }
      const balance = Number(rows[0].balance);
      const fee = Number(amount);
      if (balance < fee) throw new Error('Bot balance is insufficient.');
      await conn.query('UPDATE bingo_managed_bots SET balance = balance - ? WHERE id = ?', [fee, botId]);
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'BOT_ENTRY_FEE', 'COMPLETED', -fee, null, `Round #${roundNumber} managed bot ${botId} entry fee`, Date.now()]
      );
      await conn.commit();
      return { ok: true, balance: Number((balance - fee).toFixed(2)) };
    } catch (error) {
      await conn.rollback();
      return { ok: false, reason: error.message };
    } finally {
      conn.release();
    }
  }

  async refundManagedBotEntryFee(botId, amount, roundNumber) {
    const [rows] = await this.pool.query('SELECT bot_type FROM bingo_managed_bots WHERE id = ?', [botId]);
    if (!rows.length || rows[0].bot_type !== 'visible') return { ok: true };
    await this.pool.query('UPDATE bingo_managed_bots SET balance = balance + ? WHERE id = ?', [Number(amount), botId]);
    await this.pool.query(
      'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), 'REFUND', 'COMPLETED', Number(amount), null, `Round #${roundNumber} managed bot ${botId} entry fee refunded`, Date.now()]
    );
    return { ok: true };
  }

  async payoutManagedBot(botId, winnerAmount, houseCut, roundNumber) {
    const [rows] = await this.pool.query('SELECT bot_type FROM bingo_managed_bots WHERE id = ?', [botId]);
    if (!rows.length) return { ok: false, reason: 'Bot not found.' };
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const prize = Number(winnerAmount);
      const cut = Number(houseCut);
      if (rows[0].bot_type === 'visible') {
        await conn.query('UPDATE bingo_managed_bots SET balance = balance + ? WHERE id = ?', [prize, botId]);
      } else {
        await conn.query('UPDATE bingo_house SET bot_balance = bot_balance + ? WHERE id = 1', [prize]);
        const [h] = await conn.query('SELECT bot_balance FROM bingo_house WHERE id = 1');
        this.botBalance = Number(h[0]?.bot_balance || 0);
      }
      await conn.query('UPDATE bingo_house SET balance = balance + ? WHERE id = 1', [cut]);
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'BOT_WIN_PAYOUT', 'COMPLETED', prize, null, `Round #${roundNumber} managed bot ${botId} prize`, Date.now()]
      );
      await conn.query(
        'INSERT INTO bingo_transactions (id, type, status, amount, user_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), 'HOUSE_FEE', 'COMPLETED', cut, null, `Round #${roundNumber} house fee`, Date.now()]
      );
      await conn.commit();
      const [houseRows] = await this.pool.query('SELECT balance FROM bingo_house WHERE id = 1');
      this.houseBalance = Number(houseRows[0]?.balance || 0);
      return { ok: true };
    } catch (error) {
      await conn.rollback();
      return { ok: false, reason: error.message };
    } finally {
      conn.release();
    }
  }

  async ensureAdminAccounts(admins = []) {
    for (const admin of admins) {
      if (!admin || !String(admin.username || '').trim() || !String(admin.password || '') ||
          !['read-only', 'read-write', 'super-admin'].includes(admin.role)) continue;
      const username = String(admin.username).trim();
      await this.pool.query(
        'INSERT IGNORE INTO bingo_admins (id, username, username_lower, password_hash, role, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
        [crypto.randomUUID(), username, username.toLowerCase(), this.hashPassword(String(admin.password)), admin.role, Date.now(), Date.now()]
      );
    }
  }

  async saveIntegrationSettings(settings = {}) {
    for (const [key, value] of Object.entries(settings)) {
      await this.pool.query(
        'INSERT INTO bingo_app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_at=VALUES(updated_at)',
        [`integration_${key}`, String(value ?? ''), Date.now()]
      );
    }
    return { ok: true };
  }

  async getIntegrationSettings() {
    const [rows] = await this.pool.query("SELECT setting_key, setting_value FROM bingo_app_settings WHERE setting_key LIKE 'integration_%'");
    return Object.fromEntries(rows.map((row) => [row.setting_key.replace(/^integration_/, ''), row.setting_value]));
  }

  async verifyAdmin(username, password) {
    const [rows] = await this.pool.query(
      'SELECT id, username, password_hash, role, enabled FROM bingo_admins WHERE username_lower = ?',
      [String(username || '').trim().toLowerCase()]
    );
    if (!rows.length || !Number(rows[0].enabled)) return null;
    return this.verifyPassword(String(password || ''), rows[0].password_hash)
      ? { id: rows[0].id, username: rows[0].username, role: rows[0].role }
      : null;
  }

  async listAdmins() {
    const [rows] = await this.pool.query(
      'SELECT id, username, role, enabled, created_at, updated_at FROM bingo_admins ORDER BY created_at'
    );
    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      role: row.role,
      enabled: Boolean(row.enabled),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }));
  }

  async createAdmin({ username, password, role = 'read-only', enabled = true }) {
    const clean = String(username || '').trim();
    if (clean.length < 2 || clean.length > 64) return { ok: false, reason: 'Username must be between 2 and 64 characters.' };
    if (!String(password || '').length) return { ok: false, reason: 'Password is required.' };
    if (!['read-only', 'read-write', 'super-admin'].includes(role)) return { ok: false, reason: 'Invalid admin role.' };
    const id = crypto.randomUUID();
    const now = Date.now();
    try {
      await this.pool.query(
        'INSERT INTO bingo_admins (id, username, username_lower, password_hash, role, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, clean, clean.toLowerCase(), this.hashPassword(String(password)), role, enabled ? 1 : 0, now, now]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return { ok: false, reason: 'Admin username already exists.' };
      throw error;
    }
    return { ok: true, admin: { id, username: clean, role, enabled: Boolean(enabled), createdAt: now, updatedAt: now } };
  }

  async updateAdmin(id, updates = {}) {
    const [rows] = await this.pool.query('SELECT id, username, role, enabled, created_at FROM bingo_admins WHERE id = ?', [id]);
    if (!rows.length) return { ok: false, reason: 'Admin not found.' };
    const current = rows[0];
    const username = updates.username !== undefined ? String(updates.username).trim() : current.username;
    if (username.length < 2 || username.length > 64) return { ok: false, reason: 'Username must be between 2 and 64 characters.' };
    const role = updates.role !== undefined ? updates.role : current.role;
    if (!['read-only', 'read-write', 'super-admin'].includes(role)) return { ok: false, reason: 'Invalid admin role.' };
    const enabled = updates.enabled !== undefined ? Boolean(updates.enabled) : Boolean(current.enabled);
    const now = Date.now();
    const passwordHash = updates.password ? this.hashPassword(String(updates.password)) : null;
    try {
      if (passwordHash) {
        await this.pool.query(
          'UPDATE bingo_admins SET username=?, username_lower=?, password_hash=?, role=?, enabled=?, updated_at=? WHERE id=?',
          [username, username.toLowerCase(), passwordHash, role, enabled ? 1 : 0, now, id]
        );
      } else {
        await this.pool.query(
          'UPDATE bingo_admins SET username=?, username_lower=?, role=?, enabled=?, updated_at=? WHERE id=?',
          [username, username.toLowerCase(), role, enabled ? 1 : 0, now, id]
        );
      }
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return { ok: false, reason: 'Admin username already exists.' };
      throw error;
    }
    return { ok: true, admin: { id, username, role, enabled, createdAt: Number(current.created_at), updatedAt: now } };
  }

  async deleteAdmin(id) {
    const [rows] = await this.pool.query('SELECT role FROM bingo_admins WHERE id = ?', [id]);
    if (!rows.length) return { ok: false, reason: 'Admin not found.' };
    if (rows[0].role === 'super-admin') {
      const [countRows] = await this.pool.query("SELECT COUNT(*) AS count FROM bingo_admins WHERE role = 'super-admin'");
      if (Number(countRows[0].count) <= 1) return { ok: false, reason: 'Cannot delete the last super admin.' };
    }
    await this.pool.query('DELETE FROM bingo_admins WHERE id = ?', [id]);
    return { ok: true };
  }

  async updateTransaction(transactionId, updates = {}) {
    const [rows] = await this.pool.query(
      'SELECT id, type, status, amount, user_id, note FROM bingo_transactions WHERE id = ?',
      [transactionId]
    );
    if (!rows.length) return { ok: false, reason: 'Transaction not found.' };
    const amount = updates.amount !== undefined ? Number(updates.amount) : Number(rows[0].amount);
    if (!Number.isFinite(amount)) return { ok: false, reason: 'Invalid amount.' };
    const status = updates.status !== undefined ? String(updates.status).slice(0, 24) : rows[0].status;
    const note = updates.note !== undefined ? String(updates.note).slice(0, 255) : rows[0].note;
    await this.pool.query(
      'UPDATE bingo_transactions SET amount=?, status=?, note=? WHERE id=?',
      [amount, status, note, transactionId]
    );
    return { ok: true, transaction: { id: transactionId, type: rows[0].type, status, amount: Number(amount), userId: rows[0].user_id, note } };
  }
}

module.exports = { MySQLDB };
