// Crash wagers use the same cash wallet and house account as Bingo.
// Pending wagers reserve the maximum possible payout from the house.
const { randomUUID } = require('crypto');
const roundMoney = value => Math.round(value * 100) / 100;
const MAX_MULTIPLIER = 1000;

class CrashWallet {
  constructor(db) {
    this.db = db;
    this.memory = new Map();
  }
  async init() {
    if (!this.db.pool) return;
    await this.db.pool.query(`CREATE TABLE IF NOT EXISTS crash_wagers (
      id VARCHAR(36) PRIMARY KEY, round_id VARCHAR(36) NOT NULL,
      user_id VARCHAR(36) NOT NULL, slot TINYINT NOT NULL,
      stake DECIMAL(12,2) NOT NULL, reserve_amount DECIMAL(12,2) NOT NULL,
      status VARCHAR(16) NOT NULL, payout DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL, INDEX (status)
    )`);
    // A restarted process cannot resume its old flight clock. Return pending stakes.
    const [pending] = await this.db.pool.query("SELECT id FROM crash_wagers WHERE status = 'pending'");
    for (const row of pending) await this.finish(row.id, null);
  }
  async transaction(work) {
    const conn = await this.db.pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
  }
  async ledger(conn, type, amount, userId, note) {
    await conn.query(
      'INSERT INTO bingo_transactions (id,type,status,amount,user_id,note,created_at) VALUES (?,?,?,?,?,?,?)',
      [randomUUID(),type,'COMPLETED',amount,userId,note,Date.now()]
    );
  }
  async refresh(userId) {
    if (!this.db.pool) return;
    const [[users], [house]] = await Promise.all([
      this.db.pool.query(
        'SELECT id,username,phone_number,telegram_id,suspended,balance,bonus_balance,created_at FROM bingo_users WHERE id = ?', [userId]
      ),
      this.db.pool.query('SELECT balance FROM bingo_house WHERE id = 1')
    ]);
    if (users.length) this.db.userCache.set(userId,this.db.sanitizeUser(users[0]));
    this.db.houseBalance=Number(house[0]?.balance || 0);
  }
  async place(userId, roundId, slot, stake) {
    const id=randomUUID(), reserve=roundMoney(stake*(MAX_MULTIPLIER-1));
    const note='Crash '+roundId+' slot '+(slot+1);
    if (this.db.pool) {
      await this.transaction(async conn => {
        const [user] = await conn.query('SELECT balance,suspended FROM bingo_users WHERE id = ? FOR UPDATE',[userId]);
        if (!user.length || user[0].suspended || Number(user[0].balance)<stake) throw new Error('Insufficient cash balance.');
        const [house] = await conn.query('UPDATE bingo_house SET balance = balance - ? WHERE id = 1 AND balance >= ?',[reserve,reserve]);
        if (!house.affectedRows) throw new Error('House reserve is insufficient for this bet.');
        await conn.query('UPDATE bingo_users SET balance = balance - ? WHERE id = ?',[stake,userId]);
        await conn.query("INSERT INTO crash_wagers (id,round_id,user_id,slot,stake,reserve_amount,status,created_at) VALUES (?,?,?,?,?,?,'pending',?)",
          [id,roundId,userId,slot,stake,reserve,Date.now()]);
        await this.ledger(conn,'CRASH_BET',-stake,userId,note);
      });
      await this.refresh(userId).catch(error=>console.error('Crash wallet cache refresh failed:',error.message));
    } else {
      const user=this.db.usersById.get(userId);
      if (!user || user.suspended || user.balance<stake) throw new Error('Insufficient cash balance.');
      if (this.db.houseBalance<reserve) throw new Error('House reserve is insufficient for this bet.');
      user.balance=roundMoney(user.balance-stake);
      this.db.houseBalance=roundMoney(this.db.houseBalance-reserve);
      this.memory.set(id,{id,userId,stake,reserve,status:'pending'});
      this.db.recordTx('CRASH_BET',-stake,userId,note);
    }
    return id;
  }
  // null refunds a pending wager. Zero settles a loss.
  async finish(id, payout) {
    if (this.db.pool) {
      let userId;
      await this.transaction(async conn => {
        const [rows] = await conn.query('SELECT * FROM crash_wagers WHERE id = ? FOR UPDATE',[id]);
        if (!rows.length || rows[0].status!=='pending') return;
        const w=rows[0]; userId=w.user_id;
        const stake=Number(w.stake), reserve=Number(w.reserve_amount);
        const credit=payout===null?stake:payout;
        if (credit<0 || credit>stake+reserve+.001) throw new Error('Invalid payout.');
        await conn.query('UPDATE bingo_users SET balance = balance + ? WHERE id = ?',[credit,userId]);
        await conn.query('UPDATE bingo_house SET balance = balance + ? WHERE id = 1',
          [payout===null?reserve:roundMoney(reserve+stake-credit)]);
        await conn.query('UPDATE crash_wagers SET status = ?, payout = ? WHERE id = ?',
          [payout===null?'refunded':'settled',credit,id]);
        await this.ledger(conn,payout===null?'CRASH_REFUND':'CRASH_PAYOUT',credit,userId,'Crash wager '+id);
        if(payout!==null) await this.ledger(conn,'CRASH_HOUSE',roundMoney(stake-credit),null,'Crash wager '+id);
      });
      if (userId) await this.refresh(userId).catch(error=>console.error('Crash wallet cache refresh failed:',error.message));
    } else {
      const w=this.memory.get(id);
      if (!w || w.status!=='pending') return;
      const credit=payout===null?w.stake:payout;
      if (credit<0 || credit>w.stake+w.reserve+.001) throw new Error('Invalid payout.');
      const user=this.db.usersById.get(w.userId);
      user.balance=roundMoney(user.balance+credit);
      this.db.houseBalance=roundMoney(this.db.houseBalance+(payout===null?w.reserve:w.reserve+w.stake-credit));
      w.status=payout===null?'refunded':'settled';
      this.db.recordTx(payout===null?'CRASH_REFUND':'CRASH_PAYOUT',credit,w.userId,'Crash wager '+id);
      if(payout!==null) this.db.recordTx('CRASH_HOUSE',roundMoney(w.stake-credit),null,'Crash wager '+id);
    }
  }
}
module.exports = { CrashWallet, MAX_MULTIPLIER, roundMoney };
