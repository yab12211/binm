const { InMemoryDB } = require('./db');
const { MySQLDB } = require('./mysqlDb');

function createDatabaseFromEnv(options = {}) {
  const initialBalance = options.initialBalance ?? Number(process.env.INITIAL_BALANCE ?? 0);
  const registerBonus = options.registerBonus ?? Number(process.env.REGISTER_BONUS ?? 100);
  const referralBonus = options.referralBonus ?? Number(process.env.REFERRAL_BONUS ?? 10);
  const minDeposit = options.minDeposit ?? Number(process.env.MIN_DEPOSIT ?? 1);
  const minWithdraw = options.minWithdraw ?? Number(process.env.MIN_WITHDRAW ?? 1);
  const bonusAccountBalance = options.bonusAccountBalance ??
    Number(process.env.BONUS_ACCOUNT_BALANCE ?? 100000);
  const referralAccountBalance = options.referralAccountBalance ??
    Number(process.env.REFERRAL_ACCOUNT_BALANCE ?? 100000);
  const botAccountBalance = options.botAccountBalance ??
    Number(process.env.BOT_ACCOUNT_BALANCE ?? 100000);
  const driver = (options.driver || process.env.DB_DRIVER || '').toLowerCase();
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  const host = options.host ?? process.env.DB_HOST;

  const useMysql =
    driver === 'mysql' ||
    (driver !== 'memory' && Boolean(databaseUrl || host));

  if (useMysql) {
    const sslEnabled = String(process.env.DB_SSL || '').toLowerCase() === 'true';
    return new MySQLDB({
      initialBalance,
      registerBonus,
      referralBonus,
      minDeposit,
      minWithdraw,
      bonusAccountBalance,
      referralAccountBalance,
      botAccountBalance,
      databaseUrl: databaseUrl || null,
      connectionConfig: {
        host: host || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'bingo',
        ssl: sslEnabled ? { minVersion: 'TLSv1.2', rejectUnauthorized: false } : undefined
      }
    });
  }

  return new InMemoryDB({
    initialBalance,
    registerBonus,
    referralBonus,
    minDeposit,
    minWithdraw,
    bonusAccountBalance,
    referralAccountBalance,
    botAccountBalance
  });
}

module.exports = { createDatabaseFromEnv, InMemoryDB, MySQLDB };
