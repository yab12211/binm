const { randomBytes, randomUUID, createHash } = require('crypto');
const { CrashWallet, MAX_MULTIPLIER, roundMoney } = require('./crashWallet');
const { createSimulatedRound } = require('./aviatorSimulations');
const hash = text => createHash('sha256').update(text).digest('hex');
const CLIENT_SEED = 'skyline-demo';
const timeFor = multiplier => 1000 * (Math.sqrt(.16**2 + .008*Math.log(multiplier))-.16)/.004;
const multiplierAt = elapsed => Math.min(MAX_MULTIPLIER,Math.floor(Math.exp(.16*elapsed+.002*elapsed**2)*100)/100);

// One process owns the round clock. All changes pass through the same queue.
class CrashManager {
  constructor(db, onChange = () => {}) {
    this.wallet=new CrashWallet(db);
    this.onChange=onChange;
    this.queue=Promise.resolve();
    this.history=[];
    this.bigWins=[];
    this.last=null;
    this.timer=null;
    this.stopping=false;
    this.tickPending=false;
    this.snapshotSequence=0;
    this.streamId=randomUUID();
    this.bettingEnabled=true;
    this.minBet=1;
    this.maxBet=100;
    this.roundSummaries=[];
    this.simulationConfig=[];
    this.simulated=[];
  }
  configureSimulations(bots) { this.simulationConfig=bots; }
  configure(enabled,minBet,maxBet) {
    this.bettingEnabled=enabled;
    this.minBet=minBet;
    this.maxBet=maxBet;
  }
  validateStake(stake) {
    if(!this.bettingEnabled) throw new Error('New Aviator bets are paused.');
    if(!Number.isFinite(stake) || stake<this.minBet || stake>this.maxBet || roundMoney(stake)!==stake)
      throw new Error('Bet must be '+this.minBet+' to '+this.maxBet+' ETB with two decimal places.');
  }
  adminSnapshot() {
    const rows=(bets,period)=>Array.from(bets?.values() || [],b=>({
      round:period,username:b.name,userId:b.userId,slot:b.slot,stake:b.stake,
      target:b.target,state:period==='Next'?'queued':b.state,exit:b.exit||0,payout:b.payout||0
    }));
    const current=rows(this.bets,'Current'), next=rows(this.nextBets,'Next');
    return {id:this.id,nextId:this.nextId,phase:this.phase,start:this.start,serverNow:Date.now(),
      enabled:this.bettingEnabled,minBet:this.minBet,maxBet:this.maxBet,
      current,next,rounds:this.roundSummaries,simulations:this.simulationConfig,
      simulated:this.simulated.map(b=>({name:b.name,stake:b.stake,state:b.state,exit:b.exit})),
      totals:{current:current.length,queued:next.length,
        stake:roundMoney(current.reduce((s,b)=>s+b.stake,0)),
        paid:roundMoney(current.reduce((s,b)=>s+b.payout,0))}};
  }
  run(work) {
    const result=this.queue.then(work);
    this.queue=result.catch(()=>{});
    return result;
  }
  async init() {
    await this.wallet.init();
    this.newRound(Date.now());
    this.timer=setInterval(()=>{
      if(this.tickPending) return;
      this.tickPending=true;
      this.run(()=>this.advance(Date.now())).catch(error=>
        console.error('Crash round update failed:',error.message)).finally(()=>{this.tickPending=false;});
    },50);
    this.timer.unref();
  }
  newRound(now) {
    this.id=this.nextId||randomUUID();
    this.nextId=randomUUID();
    this.seed=randomBytes(32).toString('hex');
    this.commitment=hash(this.seed);
    const u=parseInt(hash(this.seed+':'+CLIENT_SEED).slice(0,13),16)/4503599627370496;
    this.crash=Math.min(MAX_MULTIPLIER,Math.max(1,Math.floor(97/(1-u))/100));
    this.phase='waiting';
    this.start=now+5000;
    this.end=this.start+timeFor(this.crash);
    // Bets reserved during the previous flight become this round's bets.
    this.bets=this.nextBets||new Map();
    this.nextBets=new Map();
    this.simulated=createSimulatedRound(this.simulationConfig);
  }
  key(userId,slot) { return userId+':'+slot; }
  notify() {
    try { this.onChange(); } catch(error) { console.error('Wallet update notification failed:',error.message); }
  }
  async settle(bet, multiplier) {
    const payout=multiplier?Math.floor(Math.round(bet.stake*100)*Math.round(multiplier*100)/100)/100:0;
    await this.wallet.finish(bet.id,payout);
    bet.state=multiplier?'won':'lost';
    bet.exit=multiplier || 0;
    bet.payout=payout;
    if(multiplier>=10) {
      this.bigWins.unshift({ multiplier, payout, at:Date.now(),
        player:bet.name.slice(0,2)+'•••' });
      this.bigWins=this.bigWins.slice(0,20);
    }
    this.notify();
  }
  async advance(now) {
    if(this.phase==='waiting' && now>=this.start) this.phase='flying';
    if(this.phase==='flying') {
      for(const b of this.simulated) {
        if(b.state!=='live') continue;
        if(b.target<this.crash && now>=this.start+timeFor(b.target)) {
          b.state='won'; b.exit=b.target;
        } else if(now>=this.end) b.state='lost';
      }
      for(const bet of this.bets.values()) {
        if(bet.state!=='live') continue;
        if(bet.target && bet.target<this.crash && now>=this.start+timeFor(bet.target)) {
          await this.settle(bet,bet.target);
        } else if(now>=this.end) await this.settle(bet,0);
      }
      if(now>=this.end) {
        this.phase='crashed';
        const bets=Array.from(this.bets.values());
        this.roundSummaries.unshift({id:this.id,time:now,crash:this.crash,bets:bets.length,
          stake:roundMoney(bets.reduce((s,b)=>s+b.stake,0)),
          paid:roundMoney(bets.reduce((s,b)=>s+(b.payout||0),0))});
        this.roundSummaries=this.roundSummaries.slice(0,50);
        this.last={id:this.id,seed:this.seed,commitment:this.commitment,clientSeed:CLIENT_SEED,crash:this.crash};
        this.history.unshift(this.crash);
        this.history=this.history.slice(0,25);
      }
    } else if(this.phase==='crashed' && now>=this.end+2000) this.newRound(now);
  }
  // Public clock data never includes the future crash point.
  flightFrame(now=Date.now()) {
    if(!this.id) return null;
    const phase=now>=this.end?'crashed':now>=this.start?'flying':'waiting';
    const multiplier=phase==='crashed'?this.crash:phase==='waiting'?1:
      Math.min(this.crash,multiplierAt(Math.max(0,(now-this.start)/1000)));
    return {id:this.id,streamId:this.streamId,phase,serverNow:now,start:this.start,multiplier};
  }
  snapshot(userId,now=Date.now()) {
    const elapsed=Math.max(0,(now-this.start)/1000);
    return {
      id:this.id,nextId:this.nextId,streamId:this.streamId,sequence:++this.snapshotSequence,phase:this.phase,serverNow:now,start:this.start,
      multiplier:this.phase==='waiting'?1:this.phase==='crashed'?this.crash:Math.min(this.crash,multiplierAt(Math.min(elapsed,100))),
      commitment:this.commitment,clientSeed:CLIENT_SEED,last:this.last,history:this.history,
      limits:{enabled:this.bettingEnabled,min:this.minBet,max:this.maxBet},
      slots:[0,1].map(slot=>{
        const b=this.bets.get(this.key(userId,slot));
        return b?{slot,stake:b.stake,target:b.target,state:b.state==='live' && this.phase==='waiting'?'queued':b.state,
          exit:b.exit||0,payout:b.payout||0}:null;
      }),
      nextSlots:[0,1].map(slot=>{
        const b=this.nextBets.get(this.key(userId,slot));
        return b?{slot,stake:b.stake,target:b.target,state:'queued'}:null;
      }),
      feed:[...Array.from(this.bets.values()).map(b=>({name:b.name,stake:b.stake,state:b.state,
        exit:b.exit||0,own:b.userId===userId})).reverse(),
        ...this.simulated.map(b=>({name:b.name,stake:b.stake,state:b.state,exit:b.exit,simulated:true}))].slice(0,50)
    };
  }
  async action(user,request) {
    return this.run(async()=>{
      if(this.stopping) throw new Error('Flight service is stopping.');
      await this.advance(Date.now());
      const {action,slot}=request;
      if(slot!==0 && slot!==1) throw new Error('Invalid bet slot.');
      if(request.roundId!==this.id) throw new Error('Round changed. Refresh and try again.');
      const key=this.key(user.id,slot), bet=this.bets.get(key);
      if(action==='queue' || action==='cancelNext') {
        if(this.phase==='waiting' || request.nextRoundId!==this.nextId)
          throw new Error('Next round changed. Refresh and try again.');
        const next=this.nextBets.get(key);
        if(action==='cancelNext') {
          if(!next) throw new Error('No next round bet to cancel.');
          await this.wallet.finish(next.id,null);
          this.nextBets.delete(key);
        } else {
          if(next) throw new Error('Next round slot is occupied.');
          const stake=Number(request.stake), target=request.target==null?null:Number(request.target);
          this.validateStake(stake);
          if(target!==null && (!Number.isFinite(target) || target<1.01 || target>1000 || roundMoney(target)!==target))
            throw new Error('Auto cash out must be 1.01x to 1000x.');
          const id=await this.wallet.place(user.id,this.nextId,slot,stake);
          this.nextBets.set(key,{id,userId:user.id,name:user.username,slot,stake,target,state:'live'});
        }
        this.notify();
        return this.snapshot(user.id);
      }
      if(action==='place') {
        if(this.phase!=='waiting' || bet) throw new Error('Betting is closed or slot is occupied.');
        const stake=Number(request.stake), target=request.target==null?null:Number(request.target);
        this.validateStake(stake);
        if(target!==null && (!Number.isFinite(target) || target<1.01 || target>1000 || roundMoney(target)!==target))
          throw new Error('Auto cash out must be 1.01x to 1000x.');
        const id=await this.wallet.place(user.id,this.id,slot,stake);
        this.bets.set(key,{id,userId:user.id,name:user.username,slot,stake,target,state:'live'});
        this.notify();
      } else if(action==='cancel') {
        if(this.phase!=='waiting' || !bet || bet.state!=='live') throw new Error('Cannot cancel this bet.');
        await this.wallet.finish(bet.id,null);
        this.bets.delete(key);
        this.notify();
      } else if(action==='cash') {
        const now=Date.now();
        if(this.phase!=='flying' || now>=this.end || !bet || bet.state!=='live') throw new Error('Cash out is closed.');
        const value=multiplierAt((now-this.start)/1000);
        await this.settle(bet,value);
      } else throw new Error('Unknown action.');
      return this.snapshot(user.id);
    });
  }
  async stop() {
    this.stopping=true;
    clearInterval(this.timer);
    await this.run(async()=>{
      for(const b of [...(this.bets || new Map()).values(),...(this.nextBets || new Map()).values()]) if(b.state==='live') {
        await this.wallet.finish(b.id,null);b.state='refunded';
      }
    });
  }
}
module.exports={CrashManager};
