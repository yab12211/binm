const crypto = require('crypto');

class InMemoryDB {
  constructor(options = {}) {
    this.initialBalance = options.initialBalance ?? 0;
    this.registerBonus = options.registerBonus ?? 100;
    this.referralBonus = Math.max(0, Number(options.referralBonus ?? 10) || 0);
    this.minDeposit = options.minDeposit ?? 1;
    this.minWithdraw = options.minWithdraw ?? 1;
    this.appSettings = null;
    this.usersById = new Map();
    this.usersByUsername = new Map();
    this.usersByTelegramId = new Map();
    this.usersByPhone = new Map();
    this.usersByReferralCode = new Map();
    this.sessions = new Map();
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
    this.transactions = [];
    this.roundHistory = [];
    this.managedBots = new Map();
    this.ads = new Map();
    this.adminsById = new Map();
    this.adminsByUsername = new Map();
  }

  async init() {
    if (!Number.isFinite(this.roundNumber)) this.roundNumber = 0;
    return this;
  }

  async getCurrentRoundNumber() {
    return Math.max(0, Number(this.roundNumber || 0));
  }

  async setCurrentRoundNumber(roundNumber) {
    const value = Math.max(0, Number(roundNumber) || 0);
    this.roundNumber = value;
    return { ok: true, roundNumber: value };
  }

  async close() {
    return;
  }

  async resetSystem() {
    this.usersById.clear();
    this.usersByUsername.clear();
    this.usersByTelegramId.clear();
    this.usersByPhone.clear();
    this.usersByReferralCode.clear();
    this.sessions.clear();
    this.transactions.length = 0;
    this.roundHistory.length = 0;
    this.roundNumber = 0;
    this.managedBots.clear();
    this.ads.clear();
    this.houseBalance = 0;
    this.botBalance = 0;
    this.bonusAccountBalance = 0;
    this.referralAccountBalance = 0;
    this.systemAccountNumbers = { house: '', bonus: '', referral: '', bot: '' };
    this.appSettings = null;
    this.integrationSettings = {};
    this.roundNumber = 0;
    return { ok: true };
  }

  async getAppSettings() {
    return this.appSettings ? { ...this.appSettings } : null;
  }

  async saveAppSettings(settings) {
    this.appSettings = { ...settings };
  }

  async saveIntegrationSettings(settings = {}) {
    this.integrationSettings = { ...(this.integrationSettings || {}), ...settings };
    return { ok: true };
  }

  async getIntegrationSettings() {
    return { ...(this.integrationSettings || {}) };
  }

  async listAds() {
    return Array.from(this.ads.values(), (ad) => ({ ...ad }));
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
    const now = Date.now();
    const record = {
      id: crypto.randomUUID(),
      name,
      placement: ad.placement,
      title,
      message,
      imageUrl: String(ad.imageUrl || '').trim().slice(0, 1000),
      actionUrl: String(ad.actionUrl || '').trim().slice(0, 1000),
      startsAt: ad.startsAt ? Number(ad.startsAt) : null,
      endsAt: ad.endsAt ? Number(ad.endsAt) : null,
      enabled: Boolean(ad.enabled),
      createdAt: now,
      updatedAt: now
    };
    this.ads.set(record.id, record);
    return { ok: true, ad: { ...record } };
  }

  async updateAd(id, updates = {}) {
    const ad = this.ads.get(id);
    if (!ad) return { ok: false, reason: 'Ad not found.' };
    if (updates.name !== undefined) ad.name = String(updates.name).trim().slice(0, 80);
    if (updates.title !== undefined) ad.title = String(updates.title).trim().slice(0, 120);
    if (updates.message !== undefined) ad.message = String(updates.message).trim().slice(0, 1000);
    if (updates.imageUrl !== undefined) ad.imageUrl = String(updates.imageUrl).trim().slice(0, 1000);
    if (updates.actionUrl !== undefined) ad.actionUrl = String(updates.actionUrl).trim().slice(0, 1000);
    if (updates.placement !== undefined) {
      if (!['banner', 'popup'].includes(updates.placement)) return { ok: false, reason: 'Invalid ad placement.' };
      ad.placement = updates.placement;
    }
    if (updates.enabled !== undefined) ad.enabled = Boolean(updates.enabled);
    if (updates.startsAt !== undefined) ad.startsAt = updates.startsAt ? Number(updates.startsAt) : null;
    if (updates.endsAt !== undefined) ad.endsAt = updates.endsAt ? Number(updates.endsAt) : null;
    ad.updatedAt = Date.now();
    return { ok: true, ad: { ...ad } };
  }

  async deleteAd(id) {
    if (!this.ads.has(id)) return { ok: false, reason: 'Ad not found.' };
    this.ads.delete(id);
    return { ok: true };
  }

  async ensureAdminAccounts(admins = []) {
    for (const admin of admins) {
      if (!admin || !String(admin.username || '').trim() || !String(admin.password || '') ||
          !['read-only', 'read-write', 'super-admin'].includes(admin.role)) continue;
      const username = String(admin.username).trim();
      const key = username.toLowerCase();
      if (this.adminsByUsername.has(key)) continue;
      const id = crypto.randomUUID();
      const record = {
        id,
        username,
        passwordHash: this.hashPassword(String(admin.password)),
        role: admin.role,
        enabled: true,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      this.adminsById.set(id, record);
      this.adminsByUsername.set(key, record);
    }
    return { ok: true };
  }

  async verifyAdmin(username, password) {
    const admin = this.adminsByUsername.get(String(username || '').trim().toLowerCase());
    if (!admin || !admin.enabled) return null;
    return this.verifyPassword(String(password || ''), admin.passwordHash)
      ? { id: admin.id, username: admin.username, role: admin.role }
      : null;
  }

  async listAdmins() {
    return Array.from(this.adminsById.values()).map(({ id, username, role, enabled, createdAt, updatedAt }) =>
      ({ id, username, role, enabled, createdAt, updatedAt }));
  }

  async createAdmin({ username, password, role = 'read-only', enabled = true }) {
    const clean = String(username || '').trim();
    if (clean.length < 2 || clean.length > 64) return { ok: false, reason: 'Username must be between 2 and 64 characters.' };
    if (!String(password || '').length) return { ok: false, reason: 'Password is required.' };
    if (!['read-only', 'read-write', 'super-admin'].includes(role)) return { ok: false, reason: 'Invalid admin role.' };
    if (this.adminsByUsername.has(clean.toLowerCase())) return { ok: false, reason: 'Admin username already exists.' };
    const id = crypto.randomUUID();
    const record = { id, username: clean, passwordHash: this.hashPassword(String(password)), role, enabled: Boolean(enabled), createdAt: Date.now(), updatedAt: Date.now() };
    this.adminsById.set(id, record);
    this.adminsByUsername.set(clean.toLowerCase(), record);
    return { ok: true, admin: { id, username: clean, role, enabled: record.enabled, createdAt: record.createdAt, updatedAt: record.updatedAt } };
  }

  async updateAdmin(id, updates = {}) {
    const admin = this.adminsById.get(id);
    if (!admin) return { ok: false, reason: 'Admin not found.' };
    if (updates.username !== undefined) {
      const clean = String(updates.username).trim();
      const key = clean.toLowerCase();
      if (clean.length < 2 || clean.length > 64) return { ok: false, reason: 'Username must be between 2 and 64 characters.' };
      if (this.adminsByUsername.has(key) && this.adminsByUsername.get(key) !== admin) return { ok: false, reason: 'Admin username already exists.' };
      this.adminsByUsername.delete(admin.username.toLowerCase());
      admin.username = clean;
      this.adminsByUsername.set(key, admin);
    }
    if (updates.password) admin.passwordHash = this.hashPassword(String(updates.password));
    if (updates.role !== undefined) {
      if (!['read-only', 'read-write', 'super-admin'].includes(updates.role)) return { ok: false, reason: 'Invalid admin role.' };
      admin.role = updates.role;
    }
    if (updates.enabled !== undefined) admin.enabled = Boolean(updates.enabled);
    admin.updatedAt = Date.now();
    return { ok: true, admin: { id: admin.id, username: admin.username, role: admin.role, enabled: admin.enabled, createdAt: admin.createdAt, updatedAt: admin.updatedAt } };
  }

  async deleteAdmin(id) {
    const admin = this.adminsById.get(id);
    if (!admin) return { ok: false, reason: 'Admin not found.' };
    if (admin.role === 'super-admin') {
      const superCount = Array.from(this.adminsById.values()).filter((item) => item.role === 'super-admin').length;
      if (superCount <= 1) return { ok: false, reason: 'Cannot delete the last super admin.' };
    }
    this.adminsById.delete(id);
    this.adminsByUsername.delete(admin.username.toLowerCase());
    return { ok: true };
  }

  async updateTransaction(transactionId, updates = {}) {
    const transaction = this.transactions.find((item) => item.id === transactionId);
    if (!transaction) return { ok: false, reason: 'Transaction not found.' };
    if (updates.amount !== undefined) {
      const amount = Number(updates.amount);
      if (!Number.isFinite(amount)) return { ok: false, reason: 'Invalid amount.' };
      transaction.amount = Number(amount.toFixed(2));
    }
    if (updates.status !== undefined) transaction.status = String(updates.status).slice(0, 24);
    if (updates.note !== undefined) transaction.note = String(updates.note).slice(0, 255);
    return { ok: true, transaction: { ...transaction } };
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

  recordTx(type, amount, userId = null, note = '', extra = {}) {
    const tx = {
      id: crypto.randomUUID(),
      time: Date.now(),
      type,
      status: extra.status || 'COMPLETED',
      amount: Number(amount.toFixed(2)),
      userId,
      transactionId: extra.transactionId ?? null,
      screenshotRef: extra.screenshotRef ?? null,
      accountNumber: extra.accountNumber ?? null,
      accountName: extra.accountName ?? null,
      note
    };
    this.transactions.unshift(tx);
    if (this.transactions.length > 500) {
      this.transactions.length = 500;
    }
    return tx;
  }

  sanitizeUser(user) {
    if (!user) return null;
    const balance = Number((user.balance || 0).toFixed(2));
    const bonusBalance = Number((user.bonusBalance || 0).toFixed(2));
    return {
      id: user.id,
      username: user.username,
      phoneNumber: user.phoneNumber || null,
      telegramId: user.telegramId || null,
      referralCode: user.referralCode || null,
      suspended: Boolean(user.suspended),
      balance,
      bonusBalance,
      totalBalance: Number((balance + bonusBalance).toFixed(2)),
      createdAt: user.createdAt
    };
  }

  issueToken(userId) {
    const token = crypto.randomUUID();
    this.sessions.set(token, userId);
    return token;
  }

  register(username, password) {
    const cleanUsername = String(username || '').trim();
    if (cleanUsername.length < 2 || cleanUsername.length > 24) {
      return { ok: false, reason: 'Username must be between 2 and 24 characters.' };
    }
    if (!password || String(password).length < 4) {
      return { ok: false, reason: 'Password must be at least 4 characters.' };
    }

    const key = cleanUsername.toLowerCase();
    if (this.usersByUsername.has(key)) {
      return { ok: false, reason: 'Username is already registered.' };
    }

    const id = crypto.randomUUID();
    const grantedBonus = this.registerBonus > 0 &&
      this.bonusAccountBalance >= this.registerBonus
      ? this.registerBonus
      : 0;
    if (grantedBonus > 0) {
      this.bonusAccountBalance = Number((this.bonusAccountBalance - grantedBonus).toFixed(2));
    }
    const user = {
      id,
      username: cleanUsername,
      phoneNumber: null,
      telegramId: null,
      referralCode: this.createReferralCode(),
      suspended: false,
      referredByUserId: null,
      referralRewardedAt: null,
      passwordHash: this.hashPassword(password),
      balance: Number(this.initialBalance),
      bonusBalance: grantedBonus,
      createdAt: Date.now()
    };

    this.usersById.set(id, user);
    this.usersByUsername.set(key, id);
    this.usersByReferralCode.set(user.referralCode, id);
    if (grantedBonus > 0) {
      this.recordTx(
        'REGISTER_BONUS',
        grantedBonus,
        id,
        `Registration bonus for ${cleanUsername}`
      );
    }

    const token = this.issueToken(id);
    return { ok: true, token, user: this.sanitizeUser(user) };
  }

  registerFromTelegram({ telegramId, phoneNumber, username, referralCode = null }) {
    const tgId = String(telegramId || '').trim();
    const phone = String(phoneNumber || '').trim();
    if (!tgId) return { ok: false, reason: 'Telegram ID is required.' };
    if (!phone) return { ok: false, reason: 'Phone number from Telegram contact is required.' };

    const existingTgUserId = this.usersByTelegramId.get(tgId);
    if (existingTgUserId) {
      const existing = this.usersById.get(existingTgUserId);
      if (existing.suspended) {
        return { ok: false, reason: 'This account has been suspended.' };
      }
      return {
        ok: true,
        alreadyRegistered: true,
        token: this.issueToken(existing.id),
        user: this.sanitizeUser(existing)
      };
    }

    if (this.usersByPhone.has(phone)) {
      return { ok: false, reason: 'This phone number is already registered.' };
    }

    let baseName = String(username || '').trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 18);
    if (baseName.length < 2) {
      baseName = `tg_${tgId.slice(-6)}`;
    }
    let finalName = baseName;
    let suffix = 1;
    while (this.usersByUsername.has(finalName.toLowerCase())) {
      finalName = `${baseName.slice(0, 18)}_${suffix++}`;
    }

    const id = crypto.randomUUID();
    const referrerId = referralCode ? this.usersByReferralCode.get(String(referralCode).trim()) : null;
    const grantedBonus = this.registerBonus > 0 &&
      this.bonusAccountBalance >= this.registerBonus
      ? this.registerBonus
      : 0;
    if (grantedBonus > 0) {
      this.bonusAccountBalance = Number((this.bonusAccountBalance - grantedBonus).toFixed(2));
    }
    const user = {
      id,
      username: finalName,
      phoneNumber: phone,
      telegramId: tgId,
      referralCode: this.createReferralCode(),
      suspended: false,
      referredByUserId: referrerId && referrerId !== id ? referrerId : null,
      referralRewardedAt: null,
      passwordHash: this.hashPassword(crypto.randomBytes(16).toString('hex')),
      balance: Number(this.initialBalance),
      bonusBalance: grantedBonus,
      createdAt: Date.now()
    };

    this.usersById.set(id, user);
    this.usersByUsername.set(finalName.toLowerCase(), id);
    this.usersByTelegramId.set(tgId, id);
    this.usersByPhone.set(phone, id);
    this.usersByReferralCode.set(user.referralCode, id);

    if (grantedBonus > 0) {
      this.recordTx(
        'REGISTER_BONUS',
        grantedBonus,
        id,
        `Registration bonus for ${finalName}`
      );
    }

    return {
      ok: true,
      alreadyRegistered: false,
      token: this.issueToken(id),
      user: this.sanitizeUser(user)
    };
  }

  login(username, password) {
    const key = String(username || '').trim().toLowerCase();
    const userId = this.usersByUsername.get(key);
    if (!userId) {
      return { ok: false, reason: 'Invalid username or password.' };
    }

    const user = this.usersById.get(userId);
    if (user.suspended) {
      return { ok: false, reason: 'This account has been suspended.' };
    }
    if (!this.verifyPassword(password, user.passwordHash)) {
      return { ok: false, reason: 'Invalid username or password.' };
    }

    return { ok: true, token: this.issueToken(user.id), user: this.sanitizeUser(user) };
  }

  getUserByToken(token) {
    if (!token) return null;
    const userId = this.sessions.get(token);
    if (!userId) return null;
    const user = this.usersById.get(userId) || null;
    return user && !user.suspended ? user : null;
  }

  getUserById(userId) {
    return this.usersById.get(userId) || null;
  }

  getUserByTelegramId(telegramId) {
    const userId = this.usersByTelegramId.get(String(telegramId || '').trim());
    return userId ? this.usersById.get(userId) || null : null;
  }

  updateUsername(userId, username) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };

    const cleanUsername = String(username || '').trim();
    if (cleanUsername.length < 2 || cleanUsername.length > 24) {
      return { ok: false, reason: 'Username must be between 2 and 24 characters.' };
    }
    if (!/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      return { ok: false, reason: 'Username can only contain letters, numbers, and underscores.' };
    }

    const existingId = this.usersByUsername.get(cleanUsername.toLowerCase());
    if (existingId && existingId !== userId) {
      return { ok: false, reason: 'Username is already taken.' };
    }

    this.usersByUsername.delete(user.username.toLowerCase());
    user.username = cleanUsername;
    this.usersByUsername.set(cleanUsername.toLowerCase(), userId);
    return { ok: true, user: this.sanitizeUser(user) };
  }

  createReferralCode() {
    let code;
    do {
      code = crypto.randomBytes(6).toString('hex');
    } while (this.usersByReferralCode.has(code));
    return code;
  }

  getReferralInfo(userId) {
    const user = this.usersById.get(userId);
    if (!user) return null;
    const referrals = Array.from(this.usersById.values()).filter((candidate) => candidate.referredByUserId === userId);
    const rewards = this.transactions.filter((tx) => tx.type === 'REFERRAL_BONUS' && tx.userId === userId);
    return {
      referralCode: user.referralCode,
      referralCount: referrals.length,
      rewardedCount: referrals.filter((candidate) => candidate.referralRewardedAt).length,
      referralBonus: Number(this.referralBonus),
      totalBonusEarned: Number(rewards.reduce((sum, tx) => sum + tx.amount, 0).toFixed(2))
    };
  }

  deposit(userId, amount, meta = {}) {
    const user = this.usersById.get(userId);
    const num = Number(amount);
    if (!user) return { ok: false, reason: 'User not found.' };
    if (!Number.isFinite(num) || num <= 0 || num < this.minDeposit || num > 100000) {
      return {
        ok: false,
        reason: `Minimum deposit is ${Number(this.minDeposit).toFixed(2)} ETB; maximum is 100,000 ETB.`
      };
    }
    user.balance = Number((user.balance + num).toFixed(2));
    const tx = this.recordTx('DEPOSIT', num, userId, `${user.username} deposited ${num} ETB`, {
      status: 'APPROVED',
      screenshotRef: meta.screenshotRef ?? null
    });
    let referralReward = null;
    if (
      user.referredByUserId &&
      !user.referralRewardedAt &&
      this.referralAccountBalance >= this.referralBonus
    ) {
      const referrer = this.usersById.get(user.referredByUserId);
      if (referrer && this.referralBonus > 0) {
        const reward = Number(this.referralBonus);
        this.referralAccountBalance = Number((this.referralAccountBalance - reward).toFixed(2));
        user.referralRewardedAt = Date.now();
        referrer.bonusBalance = Number((referrer.bonusBalance + reward).toFixed(2));
        const referralTx = this.recordTx(
          'REFERRAL_BONUS', reward, referrer.id,
          `Referral bonus: ${user.username} made their first deposit`
        );
        referralReward = { amount: reward, referrerUserId: referrer.id, referrerTelegramId: referrer.telegramId, transaction: referralTx };
      }
    }
    return {
      ok: true,
      transaction: tx,
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: Number((user.balance + user.bonusBalance).toFixed(2)),
      referralReward
    };
  }

  withdraw(userId, amount, meta = {}) {
    const user = this.usersById.get(userId);
    const num = Number(amount);
    if (!user) return { ok: false, reason: 'User not found.' };
    if (!Number.isFinite(num) || num <= 0 || num < this.minWithdraw) {
      return {
        ok: false,
        reason: `Minimum withdrawal is ${Number(this.minWithdraw).toFixed(2)} ETB.`
      };
    }
    if (user.balance < num) {
      return {
        ok: false,
        reason: `Insufficient withdrawable balance (${user.balance.toFixed(2)} ETB). Bonus balance: ${user.bonusBalance.toFixed(2)} ETB.`
      };
    }

    user.balance = Number((user.balance - num).toFixed(2));
    const tx = this.recordTx('WITHDRAW', -num, userId, `Withdrawal request (${meta.accountName || user.username})`, {
      status: 'PENDING',
      accountNumber: meta.accountNumber ? String(meta.accountNumber).trim() : null,
      accountName: meta.accountName ? String(meta.accountName).trim() : null
    });

    return {
      ok: true,
      transaction: tx,
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: Number((user.balance + user.bonusBalance).toFixed(2))
    };
  }

  getUserTransactions(userId, limit = 15) {
    return this.transactions.filter((tx) => tx.userId === userId).slice(0, limit);
  }

  listAdminUsers(search = '', limit = 100) {
    const query = String(search || '').trim().toLowerCase();
    return Array.from(this.usersById.values())
      .filter((user) => {
        if (!query) return true;
        return [user.username, user.phoneNumber, user.telegramId]
          .some((value) => String(value || '').toLowerCase().includes(query));
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((user) => this.sanitizeUser(user));
  }

  getAdminUser(userId) {
    return this.sanitizeUser(this.usersById.get(userId));
  }

  setUserSuspended(userId, suspended) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };
    user.suspended = Boolean(suspended);
    return { ok: true, user: this.sanitizeUser(user) };
  }

  deleteUser(userId) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };

    this.usersById.delete(userId);
    this.usersByUsername.delete(user.username.toLowerCase());
    if (user.telegramId) this.usersByTelegramId.delete(user.telegramId);
    if (user.phoneNumber) this.usersByPhone.delete(user.phoneNumber);
    if (user.referralCode) this.usersByReferralCode.delete(user.referralCode);

    for (const [token, sessionUserId] of this.sessions.entries()) {
      if (sessionUserId === userId) this.sessions.delete(token);
    }
    this.transactions = this.transactions.filter((tx) => tx.userId !== userId);
    this.roundHistory = this.roundHistory.filter((round) => round.winnerId !== userId);
    for (const candidate of this.usersById.values()) {
      if (candidate.referredByUserId === userId) {
        candidate.referredByUserId = null;
      }
    }

    return { ok: true, deletedUserId: userId };
  }

  adjustUserBalances(userId, { cashDelta = 0, bonusDelta = 0, reason = '' } = {}) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };
    const cashChange = Number(cashDelta);
    const bonusChange = Number(bonusDelta);
    const note = String(reason || '').trim().slice(0, 180);
    if (!Number.isFinite(cashChange) || !Number.isFinite(bonusChange) ||
        (cashChange === 0 && bonusChange === 0)) {
      return { ok: false, reason: 'Enter a non-zero valid cash or bonus adjustment.' };
    }
    if (!note) return { ok: false, reason: 'An audit reason is required for balance adjustments.' };
    if (user.balance + cashChange < 0 || user.bonusBalance + bonusChange < 0) {
      return { ok: false, reason: 'An adjustment cannot make a balance negative.' };
    }

    user.balance = Number((user.balance + cashChange).toFixed(2));
    user.bonusBalance = Number((user.bonusBalance + bonusChange).toFixed(2));
    if (cashChange !== 0) {
      this.recordTx('ADMIN_ADJUSTMENT', cashChange, userId, `Cash adjustment: ${note}`);
    }
    if (bonusChange !== 0) {
      this.recordTx('ADMIN_ADJUSTMENT', bonusChange, userId, `Bonus adjustment: ${note}`);
    }
    return { ok: true, user: this.sanitizeUser(user) };
  }

  listAdminTransactions({ type = 'ALL', limit = 200 } = {}) {
    return this.transactions
      .filter((tx) => type === 'ALL' || tx.type === type)
      .slice(0, limit)
      .map((tx) => {
        const user = tx.userId ? this.usersById.get(tx.userId) : null;
        return { ...tx, username: user ? user.username : null };
      });
  }

  listAdminWinners(limit = 100) {
    return this.transactions
      .filter((tx) => tx.type === 'WINNER_PAYOUT')
      .slice(0, limit)
      .map((tx) => {
        const user = tx.userId ? this.usersById.get(tx.userId) : null;
        const roundMatch = tx.note.match(/Round #(\d+)/);
        return {
          id: tx.id,
          time: tx.time,
          roundNumber: roundMatch ? Number(roundMatch[1]) : null,
          userId: tx.userId,
          username: user ? user.username : 'Unknown',
          amount: tx.amount,
          note: tx.note
        };
      });
  }

  recordRoundResult({ roundNumber, winner = null, pot = null, drawnCount = 0, finishReason = null }) {
    if (this.roundHistory.some((round) => round.roundNumber === roundNumber)) {
      return { ok: false, reason: 'Round result has already been recorded.' };
    }
    const user = winner ? this.usersById.get(winner.playerId) : null;
    const round = {
      roundNumber,
      result: winner ? 'WINNER' : 'NO_WINNER',
      winnerId: winner ? winner.playerId : null,
      winnerName: user ? user.username : winner?.playerName || null,
      cardId: winner ? winner.cardId : null,
      prize: winner ? Number(winner.prize.toFixed(2)) : 0,
      totalIncome: pot ? Number(pot.totalIncome.toFixed(2)) : 0,
      houseCut: pot ? Number(pot.houseCut.toFixed(2)) : 0,
      drawnCount,
      finishReason,
      time: Date.now()
    };
    this.roundHistory.unshift(round);
    if (this.roundHistory.length > 500) this.roundHistory.length = 500;
    this.roundNumber = Math.max(Number(this.roundNumber || 0), Number(roundNumber) || 0);
    return { ok: true, round };
  }

  listAdminRounds(limit = 100) {
    return this.roundHistory.slice(0, limit);
  }

  async getAverageRoundDrawnCount() {
    const drawnCounts = this.roundHistory
      .map((round) => Number(round.drawnCount))
      .filter(Number.isFinite);
    if (!drawnCounts.length) return null;
    return drawnCounts.reduce((total, count) => total + count, 0) / drawnCounts.length;
  }

  getAdminStats() {
    const transactions = this.transactions;
    return {
      userCount: this.usersById.size,
      transactionCount: transactions.length,
      roundCount: this.roundHistory.length,
      winnerCount: transactions.filter((tx) => tx.type === 'WINNER_PAYOUT').length,
      totalDeposits: Number(transactions.filter((tx) => tx.type === 'DEPOSIT').reduce((sum, tx) => sum + tx.amount, 0).toFixed(2)),
      totalWithdrawals: Number(Math.abs(transactions.filter((tx) => tx.type === 'WITHDRAW').reduce((sum, tx) => sum + tx.amount, 0)).toFixed(2)),
      totalPayouts: Number(transactions.filter((tx) => tx.type === 'WINNER_PAYOUT').reduce((sum, tx) => sum + tx.amount, 0).toFixed(2)),
      houseBalance: Number(this.houseBalance.toFixed(2)),
      bonusAccountBalance: Number(this.bonusAccountBalance.toFixed(2)),
      referralAccountBalance: Number(this.referralAccountBalance.toFixed(2)),
      botBalance: Number(this.botBalance.toFixed(2))
    };
  }

  getAdminAnalytics() {
    const transactions = this.transactions;
    const sum = (type) => Number(
      transactions
        .filter((tx) => tx.type === type)
        .reduce((total, tx) => total + tx.amount, 0)
        .toFixed(2)
    );
    const bonusSpent = sum('REGISTER_BONUS');
    const referralSpent = sum('REFERRAL_BONUS');
    const houseCommission = sum('HOUSE_FEE');
    const botEntryFees = Math.abs(sum('BOT_ENTRY_FEE'));
    const botPrizePayouts = sum('BOT_WIN_PAYOUT');
    const externalDeposits = sum('EXTERNAL_ACCOUNT_DEPOSIT');
    const netProfit = Number((houseCommission - bonusSpent - referralSpent).toFixed(2));
    return {
      ...this.getAdminStats(),
      totalBonusSpent: bonusSpent,
      totalReferralSpent: referralSpent,
      totalHouseCommission: houseCommission,
      totalBotEntryFees: botEntryFees,
      totalBotPrizePayouts: botPrizePayouts,
      totalExternalDeposits: externalDeposits,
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

  saveSystemAccountNumbers(numbers = {}) {
    const allowed = ['house', 'bonus', 'referral', 'bot'];
    for (const type of allowed) {
      if (!Object.hasOwn(numbers, type)) continue;
      const value = String(numbers[type] || '').trim();
      if (value.length > 128) {
        return { ok: false, reason: `${type} account number is too long.` };
      }
      this.systemAccountNumbers[type] = value;
    }
    return { ok: true, accounts: this.getAdminAnalytics().accounts };
  }

  transferSystemBalance(fromType, toType, amount) {
    const balances = {
      house: 'houseBalance',
      bonus: 'bonusAccountBalance',
      referral: 'referralAccountBalance',
      bot: 'botBalance'
    };
    if (!balances[fromType] || !balances[toType] || fromType === toType) {
      return { ok: false, reason: 'Choose two different valid accounts.' };
    }

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      return { ok: false, reason: 'Transfer amount must be greater than zero.' };
    }
    const sourceKey = balances[fromType];
    const targetKey = balances[toType];
    if (this[sourceKey] < value) {
      return { ok: false, reason: `Insufficient ${fromType} account balance.` };
    }
    this[sourceKey] = Number((this[sourceKey] - value).toFixed(2));
    this[targetKey] = Number((this[targetKey] + value).toFixed(2));
    this.recordTx(
      'SYSTEM_TRANSFER',
      value,
      null,
      `Transfer from ${fromType} account to ${toType} account`
    );
    return {
      ok: true,
      accounts: this.getAdminAnalytics().accounts
    };
  }

  depositSystemAccount(toType, amount, externalAccountNumber) {
    const balances = {
      house: 'houseBalance',
      bonus: 'bonusAccountBalance',
      referral: 'referralAccountBalance',
      bot: 'botBalance'
    };
    if (!balances[toType]) {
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

    const targetKey = balances[toType];
    this[targetKey] = Number((this[targetKey] + value).toFixed(2));
    this.recordTx(
      'EXTERNAL_ACCOUNT_DEPOSIT',
      value,
      null,
      `External account ${sourceAccount} deposited to ${toType} account`,
      { accountNumber: sourceAccount }
    );
    return {
      ok: true,
      accounts: this.getAdminAnalytics().accounts
    };
  }

  listWithdrawals(status = 'PENDING') {
    return this.transactions
      .filter((tx) => tx.type === 'WITHDRAW' && (!status || status === 'ALL' || tx.status === status))
      .map((tx) => {
        const u = this.usersById.get(tx.userId);
        return {
          ...tx,
          amountAbs: Number(Math.abs(tx.amount).toFixed(2)),
          username: u ? u.username : 'Unknown',
          phoneNumber: u ? u.phoneNumber : null,
          telegramId: u ? u.telegramId : null
        };
      });
  }

  approveWithdrawal(txId) {
    const tx = this.transactions.find((t) => t.id === txId && t.type === 'WITHDRAW');
    if (!tx) return { ok: false, reason: 'Withdrawal transaction not found.' };
    if (tx.status !== 'PENDING') {
      return { ok: false, reason: `Withdrawal is already ${tx.status}.` };
    }
    tx.status = 'APPROVED';
    const u = this.usersById.get(tx.userId);
    return {
      ok: true,
      transaction: {
        ...tx,
        amountAbs: Number(Math.abs(tx.amount).toFixed(2)),
        username: u ? u.username : 'Unknown',
        telegramId: u ? u.telegramId : null
      }
    };
  }

  rejectWithdrawal(txId, reason = 'Rejected by admin') {
    const tx = this.transactions.find((t) => t.id === txId && t.type === 'WITHDRAW');
    if (!tx) return { ok: false, reason: 'Withdrawal transaction not found.' };
    if (tx.status !== 'PENDING') {
      return { ok: false, reason: `Withdrawal is already ${tx.status}.` };
    }
    tx.status = 'REJECTED';
    const refundAmount = Number(Math.abs(tx.amount).toFixed(2));
    const u = this.usersById.get(tx.userId);
    if (u) {
      u.balance = Number((u.balance + refundAmount).toFixed(2));
      this.recordTx('REFUND', refundAmount, u.id, `Withdrawal rejected & refunded: ${reason}`);
    }
    return {
      ok: true,
      transaction: {
        ...tx,
        amountAbs: refundAmount,
        username: u ? u.username : 'Unknown',
        telegramId: u ? u.telegramId : null
      }
    };
  }

  chargeEntryFee(userId, amount, roundNumber) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };
    const total = Number((user.balance + user.bonusBalance).toFixed(2));
    if (total < amount) {
      return {
        ok: false,
        reason: `Insufficient balance (${total.toFixed(2)} ETB). Need ${amount} ETB to join.`
      };
    }

    const bonusUsed = Number(Math.min(user.bonusBalance, amount).toFixed(2));
    const realUsed = Number((amount - bonusUsed).toFixed(2));

    user.bonusBalance = Number((user.bonusBalance - bonusUsed).toFixed(2));
    user.balance = Number((user.balance - realUsed).toFixed(2));

    this.recordTx(
      'ENTRY_FEE',
      -amount,
      userId,
      `Round #${roundNumber} entry (${bonusUsed} bonus, ${realUsed} real)`
    );

    return {
      ok: true,
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: Number((user.balance + user.bonusBalance).toFixed(2)),
      bonusUsed,
      realUsed
    };
  }

  chargeBotEntryFee(amount, roundNumber) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0 || this.botBalance < num) {
      return { ok: false, reason: 'Bot account balance is insufficient.' };
    }

    this.botBalance = Number((this.botBalance - num).toFixed(2));
    this.recordTx(
      'BOT_ENTRY_FEE',
      -num,
      null,
      `Round #${roundNumber} bot entry fee`
    );
    return { ok: true, botBalance: this.botBalance };
  }

  refundEntryFee(userId, amount, roundNumber, split = null) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'User not found.' };

    const bonusRefund = split ? Number(split.bonusUsed || 0) : 0;
    const realRefund = split ? Number(split.realUsed || 0) : Number(amount);

    user.bonusBalance = Number((user.bonusBalance + bonusRefund).toFixed(2));
    user.balance = Number((user.balance + realRefund).toFixed(2));

    this.recordTx(
      'REFUND',
      bonusRefund + realRefund,
      userId,
      `Round #${roundNumber} entry fee refunded`
    );

    return {
      ok: true,
      balance: user.balance,
      bonusBalance: user.bonusBalance,
      totalBalance: Number((user.balance + user.bonusBalance).toFixed(2))
    };
  }

  payoutWinner(userId, winnerAmount, houseCut, roundNumber) {
    const user = this.usersById.get(userId);
    if (!user) return { ok: false, reason: 'Winner user not found.' };

    const winVal = Number(winnerAmount.toFixed(2));
    const houseVal = Number(houseCut.toFixed(2));

    user.balance = Number((user.balance + winVal).toFixed(2));
    this.houseBalance = Number((this.houseBalance + houseVal).toFixed(2));

    this.recordTx('WINNER_PAYOUT', winVal, userId, `Round #${roundNumber} prize (90% of pot)`);
    this.recordTx('HOUSE_FEE', houseVal, null, `Round #${roundNumber} house fee (10%)`);

    return {
      ok: true,
      winnerBalance: user.balance,
      houseBalance: this.houseBalance
    };
  }

  recordBotWinner(winnerAmount, houseCut, roundNumber) {
    const winVal = Number(winnerAmount.toFixed(2));
    const houseVal = Number(houseCut.toFixed(2));
    this.botBalance = Number((this.botBalance + winVal).toFixed(2));
    this.houseBalance = Number((this.houseBalance + houseVal).toFixed(2));
    this.recordTx('BOT_WIN_PAYOUT', winVal, null, `Round #${roundNumber} bot prize`);
    this.recordTx('HOUSE_FEE', houseVal, null, `Round #${roundNumber} bot house fee`);
    return { ok: true, botBalance: this.botBalance, houseBalance: this.houseBalance };
  }

  async listManagedBots() {
    return Array.from(this.managedBots.values(), (bot) => ({ ...bot }));
  }

  async createManagedBot({ name, type = 'visible', balance = 0, winChance = 100, enabled = true }) {
    const cleanName = String(name || '').trim().slice(0, 24);
    if (cleanName.length < 2) return { ok: false, reason: 'Bot name must be at least 2 characters.' };
    if (!['visible', 'hidden'].includes(type)) return { ok: false, reason: 'Invalid bot type.' };
    const initialBalance = Math.max(0, Number(balance) || 0);
    if (type === 'visible' && initialBalance > this.houseBalance) {
      return { ok: false, reason: `Insufficient house balance. Available ${this.houseBalance.toFixed(2)} ETB.` };
    }
    if (type === 'visible' && initialBalance > 0) {
      this.houseBalance = Number((this.houseBalance - initialBalance).toFixed(2));
      this.recordTx('BOT_ACCOUNT_FUNDING', -initialBalance, null, `${cleanName} initial bot account funding`);
    }
    const bot = {
      id: `managed-${crypto.randomUUID()}`,
      name: cleanName,
      type,
      balance: initialBalance,
      winChance: Math.max(0, Math.min(100, Number(winChance) || 0)),
      enabled: Boolean(enabled),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.managedBots.set(bot.id, bot);
    return { ok: true, bot: { ...bot } };
  }

  async updateManagedBot(botId, updates = {}) {
    const bot = this.managedBots.get(botId);
    if (!bot) return { ok: false, reason: 'Bot not found.' };
    if (updates.name !== undefined) {
      const name = String(updates.name).trim().slice(0, 24);
      if (name.length < 2) return { ok: false, reason: 'Bot name must be at least 2 characters.' };
      bot.name = name;
    }
    if (updates.type !== undefined) {
      if (!['visible', 'hidden'].includes(updates.type)) return { ok: false, reason: 'Invalid bot type.' };
      bot.type = updates.type;
    }
    if (updates.winChance !== undefined) {
      bot.winChance = Math.max(0, Math.min(100, Number(updates.winChance) || 0));
    }
    if (updates.enabled !== undefined) bot.enabled = Boolean(updates.enabled);
    bot.updatedAt = Date.now();
    return { ok: true, bot: { ...bot } };
  }

  async deleteManagedBot(botId) {
    if (!this.managedBots.has(botId)) return { ok: false, reason: 'Bot not found.' };
    this.managedBots.delete(botId);
    return { ok: true };
  }

  async adjustManagedBotBalance(botId, amount, reason = '') {
    const bot = this.managedBots.get(botId);
    if (!bot) return { ok: false, reason: 'Bot not found.' };
    if (bot.type !== 'visible') return { ok: false, reason: 'Only visible bots have a separate player account.' };
    const delta = Number(amount);
    if (!Number.isFinite(delta) || delta === 0) return { ok: false, reason: 'Adjustment amount must be non-zero.' };
    if (delta > 0) {
      if (delta > this.houseBalance) return { ok: false, reason: `Insufficient house balance. Available ${this.houseBalance.toFixed(2)} ETB.` };
      this.houseBalance = Number((this.houseBalance - delta).toFixed(2));
    }
    const nextBalance = Number((bot.balance + delta).toFixed(2));
    if (nextBalance < 0) {
      if (delta > 0) this.houseBalance = Number((this.houseBalance + delta).toFixed(2));
      return { ok: false, reason: 'Adjustment cannot make bot balance negative.' };
    }
    if (delta < 0) {
      this.houseBalance = Number((this.houseBalance - delta).toFixed(2));
    }
    bot.balance = nextBalance;
    bot.updatedAt = Date.now();
    this.recordTx('BOT_ACCOUNT_TRANSFER', delta > 0 ? -delta : delta, null, reason || `Managed bot ${bot.name} balance adjustment`);
    return { ok: true, bot: { ...bot } };
  }

  async chargeManagedBotEntryFee(botId, amount, roundNumber) {
    const bot = this.managedBots.get(botId);
    if (!bot) return { ok: false, reason: 'Bot not found.' };
    if (bot.type !== 'visible') return { ok: true, skipped: true };
    const fee = Number(amount);
    if (bot.balance < fee) return { ok: false, reason: 'Bot balance is insufficient.' };
    bot.balance = Number((bot.balance - fee).toFixed(2));
    this.recordTx('BOT_ENTRY_FEE', -fee, null, `Round #${roundNumber} ${bot.name} entry fee`);
    return { ok: true, balance: bot.balance };
  }

  async refundManagedBotEntryFee(botId, amount, roundNumber) {
    const bot = this.managedBots.get(botId);
    if (!bot || bot.type !== 'visible') return { ok: true };
    bot.balance = Number((bot.balance + Number(amount)).toFixed(2));
    this.recordTx('REFUND', Number(amount), null, `Round #${roundNumber} ${bot.name} entry fee refunded`);
    return { ok: true, balance: bot.balance };
  }

  async payoutManagedBot(botId, winnerAmount, houseCut, roundNumber) {
    const bot = this.managedBots.get(botId);
    if (!bot) return { ok: false, reason: 'Bot not found.' };
    const prize = Number(winnerAmount);
    if (bot.type === 'visible') {
      bot.balance = Number((bot.balance + prize).toFixed(2));
      this.recordTx('BOT_WIN_PAYOUT', prize, null, `Round #${roundNumber} ${bot.name} prize`);
    } else {
      this.botBalance = Number((this.botBalance + prize).toFixed(2));
      this.recordTx('BOT_WIN_PAYOUT', prize, null, `Round #${roundNumber} hidden house bot ${bot.name} prize`);
    }
    this.houseBalance = Number((this.houseBalance + Number(houseCut)).toFixed(2));
    this.recordTx('HOUSE_FEE', Number(houseCut), null, `Round #${roundNumber} house fee`);
    return { ok: true };
  }
}

module.exports = { InMemoryDB };
