/* The server owns rounds, wagers and wallet balances. This client draws the flight. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const fmt=n=>Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const mult=n=>Number(n||1).toFixed(2)+'x';
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  let token=sessionStorage.getItem('bingo_auth_token')||'', state=null, user=null;
  let received=0, online=false, polling=false, revision=0, sound=false, audio=null, engine=null;
  let lastFeed='',lastHistory='',toastTimer, crashFlash=0, cashFlash=0, previousPhase='';
  let streak=0,best=0,celebrationUntil=0,confetti=[];
  const pending=new Set(), repeats=[null,null], cards=[];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function toast(text) {
    $('toast').textContent=text;$('toast').classList.add('show');
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),2000);
  }
  function tone(f,d=.15,type='sine',delay=0,end=f) {
    if(!sound||!audio) return;
    const t=audio.currentTime+delay,o=audio.createOscillator(),g=audio.createGain();
    o.type=type;o.frequency.setValueAtTime(f,t);o.frequency.exponentialRampToValueAtTime(end,t+d);
    g.gain.setValueAtTime(.001,t);g.gain.exponentialRampToValueAtTime(.08,t+.012);
    g.gain.exponentialRampToValueAtTime(.001,t+d);o.connect(g);g.connect(audio.destination);
    o.start(t);o.stop(t+d+.01);o.onended=()=>{o.disconnect();g.disconnect();};
  }
  function stopEngine() {
    if(engine){engine.stop();engine.disconnect();engine=null;}
  }
  function syncEngine(value) {
    if(!sound||!audio||state?.phase!=='flying'){stopEngine();return;}
    if(!engine){
      engine=audio.createOscillator();engine.type='triangle';engine.frequency.value=65;
      const gain=audio.createGain();gain.gain.value=.018;engine.connect(gain);gain.connect(audio.destination);
      engine.onended=()=>gain.disconnect();engine.start();
    }
    engine.frequency.setTargetAtTime(65+Math.min(140,Math.log(Math.max(1,value))*35),audio.currentTime,.1);
  }
  $('mute').onclick=()=>{
    sound=!sound;
    if(sound){
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(Audio){audio=audio||new Audio();audio.resume().catch(()=>{});tone(550);}
      else sound=false;
    } else stopEngine();
    $('mute').textContent=sound?'♫':'♩';
    $('mute').setAttribute('aria-label',sound?'Mute sound':'Enable sound');
  };
  async function authenticate() {
    const web=window.Telegram?.WebApp;
    web?.ready();web?.expand();
    if(token) return true;
    if(!web?.initData) return false;
    const response=await fetch('/api/auth/telegram-webapp',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:web.initData})
    });
    const data=await response.json();
    if(!response.ok||!data.ok) throw new Error(data.reason||'Open the game from Telegram.');
    token=data.token;sessionStorage.setItem('bingo_auth_token',token);return true;
  }
  function stopRepeats() {
    repeats.forEach((_,i)=>{repeats[i]=null;if(cards[i]) cards[i].repeat.checked=false;});
  }
  function offline(message) {
    online=false;stopRepeats();stopEngine();
    $('connection').textContent=message;$('connection').classList.remove('connected');$('connection').classList.add('error');renderCards();
  }
  function accept(data) {
    const oldId=state?.id,oldPhase=previousPhase,oldState=state;
    state=data.state;user=data.user;received=performance.now();online=true;previousPhase=state.phase;
    if(oldId && oldId!==state.id && oldState.slots.some(Boolean)){
      streak=oldState.slots.some(b=>b?.state==='won')?streak+1:0;
      $('streak').textContent=streak+' rounds';
      $('streakCard').classList.toggle('streak-on',streak>=3);
    }
    state.slots.forEach(b=>{
      if(b?.state==='won' && b.exit>best){best=b.exit;$('best').textContent=mult(best);}
    });
    if(state.phase==='crashed'){
      const top=state.feed.filter(b=>b.state==='won').sort((a,b)=>b.stake*b.exit-a.stake*a.exit)[0];
      $('topCash').textContent=top?top.name+' · '+mult(top.exit):'—';
    }
    $('connection').textContent='Connected · '+(user?.username||'Player')+' · Bonus '+fmt(user?.bonusBalance)+' ETB';
    $('connection').classList.remove('error');$('connection').classList.add('connected');
    $('balance').textContent=fmt(user?.balance);
    $('commitment').textContent=state.commitment;
    $('roundId').textContent='ROUND '+state.id.slice(0,8).toUpperCase();
    if(state.last){
      $('reveal').textContent=state.last.seed;$('lastCommitment').textContent=state.last.commitment;
      $('verification').textContent=mult(state.last.crash)+' · client: '+state.last.clientSeed;
    }
    if(oldPhase==='flying' && state.phase==='crashed'){
      crashFlash=performance.now();tone(160,.45,'sawtooth',0,25);
    }
    if(oldId===state.id && state.slots.some((s,i)=>s?.state==='won' && cards[i].lastState!=='won')){
      cashFlash=performance.now();tone(660);tone(880,.16,'sine',.09);tone(1200,.2,'sine',.18);
      const big=state.slots.find((s,i)=>s?.state==='won' && s.exit>=10 && cards[i].lastState!=='won');
      if(big) celebrate(big.payout);
    }
    renderCards();renderFeed();renderHistory();
    if(oldId && oldId!==state.id && state.phase==='waiting'){
      repeats.forEach((r,i)=>{
        if(r && r.remaining>0) submit(i,'place',r,true);
      });
    }
  }
  async function poll() {
    if(polling||pending.size) return;
    polling=true;const rev=revision;
    try {
      if(!await authenticate()){
        offline('Open Aviator from the Telegram bot to play.');return;
      }
      const res=await fetch('/api/crash/state',{headers:{Authorization:'Bearer '+token}});
      const data=await res.json();
      if(rev!==revision) return;
      if(res.status===401){token='';sessionStorage.removeItem('bingo_auth_token');}
      if(!res.ok||!data.ok) throw new Error(data.reason||'Connection failed.');
      accept(data);
    } catch(error) {if(rev===revision) offline(error.message||'Connection lost.');}
    finally {polling=false;}
  }
  async function submit(i,action,config=null,automatic=false) {
    if(!online||!state||pending.has(i)) return false;
    if(action==='place' && performance.now()<celebrationUntil){
      if(automatic){repeats[i]=null;cards[i].repeat.checked=false;renderCards();}
      toast('Celebration in progress.');return false;
    }
    if(action==='place' && !config){
      const c=cards[i],stake=Number(c.amount.value),target=c.auto.checked?Number(c.target.value):null;
      if(!Number.isFinite(stake)||stake<1||stake>100) {toast('Bet must be 1 to 100 ETB.');return false;}
      if(target!==null && (!Number.isFinite(target)||target<1.01||target>1000)){
        toast('Choose an auto cash out from 1.01x to 1000x.');return false;
      }
      config={stake:Math.round(stake*100)/100,target};
      if(c.repeat.checked){
        const count=Number(c.count.value);
        if(target===null||!Number.isInteger(count)||count<2||count>20){
          toast('Repeating requires auto cash out and 2 to 20 rounds.');return false;
        }
        config.remaining=count-1;
      }
    }
    if(action==='cancel'){repeats[i]=null;cards[i].repeat.checked=false;}
    pending.add(i);revision++;renderCards();
    try {
      const res=await fetch('/api/crash/action',{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({action,slot:i,roundId:state.id,stake:config?.stake,target:config?.target})
      });
      const data=await res.json();
      if(!res.ok||!data.ok) throw new Error(data.reason||'Action failed.');
      // Apply repeat configuration only after the server accepts the wager.
      if(action==='place'){
        if(automatic){rDecrement(i,config);}
        else if(config.remaining){repeats[i]=config;}
      }
      accept(data);
      if(action==='cash') toast('Cashed out · +'+fmt(data.state.slots[i]?.payout)+' ETB');
      else if(action==='cancel') toast('Bet cancelled.');
      else if(!automatic) toast('Bet placed.');
      return true;
    } catch(error) {
      if(action==='place'){repeats[i]=null;cards[i].repeat.checked=false;}
      toast(error.message||'Action failed.');return false;
    } finally {pending.delete(i);renderCards();}
  }
  function rDecrement(i,config) {
    config.remaining--;
    if(config.remaining<=0){repeats[i]=null;cards[i].repeat.checked=false;}
  }
  for(let i=0;i<2;i++){
    const el=document.createElement('article');el.className='bet-card';
    el.innerHTML='<div class="card-head"><h3>Bet '+(i+1)+'</h3><span class="slot-state">Ready</span></div>'+
      '<div class="stake-stepper"><button class="minus" type="button" aria-label="Decrease bet">−</button>'+
      '<input class="amount" aria-label="Bet '+(i+1)+' amount in ETB" type="number" min="1" max="100" step=".01" value="'+(i?5:10)+'">'+
      '<button class="plus" type="button" aria-label="Increase bet">+</button></div>'+
      '<button class="action">Bet</button>'+
      '<details class="bet-options"><summary>Auto cash out &amp; options</summary>'+
      '<div class="quick"></div><label class="check"><input class="auto" type="checkbox"> Auto cash out</label>'+
      '<label class="field target-field" hidden>Target multiplier<input class="target" type="number" min="1.01" max="1000" step=".01" value="2.00"></label>'+
      '<div class="repeat-controls"><label class="check"><input class="repeat" type="checkbox"> Repeat bets</label>'+
      '<label class="field repeat-field" hidden>Total rounds<input class="count" type="number" min="2" max="20" value="5"></label></div></details>'+
      '<button class="repeat-stop" hidden>Stop repeating</button>';
    $('bets').append(el);
    const q=s=>el.querySelector(s);
    const c={el,amount:q('.amount'),auto:q('.auto'),target:q('.target'),action:q('.action'),
      label:q('.slot-state'),repeat:q('.repeat'),count:q('.count'),lastState:null};
    c.auto.onchange=()=>q('.target-field').hidden=!c.auto.checked;
    c.repeat.onchange=()=>q('.repeat-field').hidden=!c.repeat.checked;
    q('.minus').onclick=()=>{c.amount.value=clamp((Number(c.amount.value)||1)-1,1,100).toFixed(2);};
    q('.plus').onclick=()=>{c.amount.value=clamp((Number(c.amount.value)||1)+1,1,100).toFixed(2);};
    q('.repeat-stop').onclick=()=>{repeats[i]=null;c.repeat.checked=false;q('.repeat-field').hidden=true;renderCards();};
    ['+1','+5','+10','+50','Max','½','2x'].forEach(label=>{
      const b=document.createElement('button');b.textContent=label;
      b.onclick=()=>{
        let n=Number(c.amount.value)||0;
        n=label==='Max'?100:label==='½'?n/2:label==='2x'?n*2:n+Number(label.slice(1));
        c.amount.value=clamp(n,1,100).toFixed(2);
      };q('.quick').append(b);
    });
    c.action.onclick=()=>{
      const b=state?.slots[i];
      submit(i,b?.state==='queued'?'cancel':b?.state==='live'?'cash':'place');
    };
    cards.push(c);
  }
  function renderCards() {
    cards.forEach((c,i)=>{
      const b=state?.slots[i],locked=['queued','live'].includes(b?.state);
      const editable=online&&state?.phase==='waiting'&&!locked&&!pending.has(i);
      [c.amount,c.auto,c.target,c.repeat,c.count,...c.el.querySelectorAll('.quick button, .stake-stepper button')].forEach(x=>x.disabled=!editable);
      c.action.className='action'+(b?.state==='live'?' cash':b?.state==='queued'?' cancel':'');
      c.action.textContent=b?.state==='queued'?'Cancel':b?.state==='live'?'Cash Out':'Bet';
      c.action.disabled=!online||pending.has(i)||!(b?.state==='queued'||b?.state==='live'||editable);
      c.label.textContent=b?.state==='won'?'Won '+mult(b.exit):b?.state==='lost'?'Crashed':b?.state||'Ready';
      c.lastState=b?.state||null;
      const stop=c.el.querySelector('.repeat-stop');
      stop.hidden=!repeats[i];stop.textContent=repeats[i]?'Stop repeating ('+repeats[i].remaining+' left)':'Stop repeating';
      c.el.querySelector('.repeat-field').hidden=!c.repeat.checked;
    });
  }
  function renderFeed() {
    const key=JSON.stringify(state.feed);if(key===lastFeed) return;lastFeed=key;
    $('feedList').replaceChildren();
    state.feed.forEach(b=>{
      const row=document.createElement('div');row.className='feed-row';
      const name=document.createElement('span');name.textContent=b.own?'You':b.name;
      const stake=document.createElement('span');stake.textContent=fmt(b.stake);
      const result=document.createElement('span');result.className=b.state==='won'?'low':b.state==='lost'?'high':'muted';
      result.textContent=b.state==='won'?mult(b.exit):b.state==='lost'?'Crashed':state.phase==='waiting'?'Queued':'Flying';
      row.append(name,stake,result);$('feedList').append(row);
    });
  }
  function renderHistory() {
    const key=JSON.stringify(state.history);if(key===lastHistory) return;lastHistory=key;
    $('historyList').replaceChildren();
    state.history.forEach(n=>{
      const el=document.createElement('span');el.className='pill '+(n<2?'low':n<=10?'mid':'high');
      el.textContent=mult(n);$('historyList').append(el);
    });
  }
  $('fairOpen').onclick=()=>$('fairDialog').showModal();
  $('verify').onclick=()=>{
    if(!state?.last){$('verifyResult').textContent='No completed round yet.';return;}
    const l=state.last,ok=Fair.hash(l.seed)===l.commitment&&Fair.crash(l.seed,l.clientSeed)===l.crash;
    $('verifyResult').textContent=ok?'Commitment and result verified.':'Verification failed.';
  };
  document.addEventListener('keydown',e=>{
    if(e.code==='Space'&&!e.repeat&&!document.querySelector('dialog[open]')&&
      !['INPUT','BUTTON','SELECT','TEXTAREA','A'].includes(document.activeElement.tagName)&&state?.phase==='flying'){
      e.preventDefault();state.slots.forEach((b,i)=>{if(b?.state==='live') submit(i,'cash');});
    }
  });
  // Rendering is interpolated between server snapshots. Settlement always uses server time.
  const canvas=$('flight'),p=canvas.getContext('2d');
  function celebrate(payout) {
    celebrationUntil=performance.now()+2200;$('megaAmount').textContent='+'+fmt(payout)+' ETB';
    $('celebration').hidden=false;
    confetti=Array.from({length:reduced?0:75},()=>({
      x:Math.random(),y:-Math.random()*.7,v:.35+Math.random()*.5,a:Math.random()*6
    }));
    [523,659,784,1047].forEach((f,i)=>tone(f,.25,'triangle',i*.07));
  }
  function drawCelebration(now,dt) {
    if(!celebrationUntil) return;
    if(now>=celebrationUntil){celebrationUntil=0;$('celebration').hidden=true;return;}
    const c=$('confetti'),w=innerWidth,h=innerHeight;
    if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
    const pen=c.getContext('2d');pen.clearRect(0,0,w,h);
    confetti.forEach((v,i)=>{
      v.y+=v.v*dt;v.a+=dt*3;
      pen.save();pen.translate(v.x*w,v.y*h);pen.rotate(v.a);
      pen.fillStyle=['#ffcb52','#fff1ae','#ff6e87','#54eab9'][i%4];pen.fillRect(-3,-5,6,10);pen.restore();
    });
  }
  let w=1,h=1,particles=[];
  function resize(){
    const r=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,1.5);
    w=Math.max(1,r.width);h=Math.max(1,r.height);canvas.width=w*d;canvas.height=h*d;p.setTransform(d,0,0,d,0,0);
  }
  function point(v){
    const t=(Math.sqrt(.16**2+.008*Math.log(Math.max(1,v)))-.16)/.004;
    const x=clamp(1-Math.exp(-t/7),0,.96);
    return {x:w*(.075+.89*x),y:h*(.91-.78*x**1.75)};
  }
  function plane(x,y,now) {
    p.save();p.translate(x,y);p.rotate(-.16);p.scale(clamp(w/620,.68,1.1),clamp(w/620,.68,1.1));
    p.fillStyle='#f42243';p.beginPath();p.moveTo(-35,-2);p.lineTo(-39,-19);p.lineTo(-31,-19);
    p.lineTo(-19,-5);p.quadraticCurveTo(4,-13,24,-8);p.quadraticCurveTo(36,-5,37,0);
    p.quadraticCurveTo(28,9,2,8);p.lineTo(-34,3);p.closePath();p.fill();
    p.fillStyle='#c81032';p.beginPath();p.moveTo(-7,0);p.lineTo(-20,21);p.lineTo(-5,20);p.lineTo(14,1);p.closePath();p.fill();
    p.fillStyle='#ff5870';p.beginPath();p.moveTo(-5,-3);p.lineTo(-17,-16);p.lineTo(-5,-16);p.lineTo(11,-4);p.closePath();p.fill();
    p.fillStyle='#f5d4d9';p.beginPath();p.ellipse(21,-5,7,2.7,-.1,0,Math.PI*2);p.fill();
    p.fillStyle='#dbeaff99';p.beginPath();p.ellipse(37,0,2,4+Math.abs(Math.sin(now*.035))*12,0,0,Math.PI*2);p.fill();p.restore();
  }
  let previous=performance.now(),exploded=0;
  function frame(now) {
    const dt=clamp((now-previous)/1000,0,.05);previous=now;
    let value=state?.multiplier||1;
    if(state?.phase==='flying'){
      const serverTime=state.serverNow+Math.min(350,now-received);
      const t=Math.max(0,(serverTime-state.start)/1000);
      value=Math.max(value,Math.floor(Math.exp(.16*t+.002*t*t)*100)/100);
      value=Math.min(value,1000);
    }
    const g=p.createLinearGradient(0,0,0,h);g.addColorStop(0,'#171719');g.addColorStop(1,'#101011');
    p.fillStyle=g;p.fillRect(0,0,w,h);
    if(state?.phase==='flying'||state?.phase==='crashed'){
      const ox=w*.075,oy=h*.91,r=Math.hypot(w,h)*1.3;
      for(let i=0;i<12;i++){
        const a=-Math.PI/2+i*Math.PI/24+(reduced?0:Math.sin(now*.00025)*.035);
        p.beginPath();p.moveTo(ox,oy);
        p.lineTo(ox+Math.cos(a)*r,oy+Math.sin(a)*r);
        p.lineTo(ox+Math.cos(a+.065)*r,oy+Math.sin(a+.065)*r);p.closePath();
        p.fillStyle='#ffffff0b';p.fill();
      }
    }
    const q=point(value);
    if(state && state.phase!=='waiting'){
      const progress=clamp(Math.log(Math.max(1,value))/Math.log(1000),0,1);
      p.beginPath();
      for(let i=0;i<=50;i++){
        const z=point(Math.exp(Math.log(1000)*progress*i/50));
        if(i===0)p.moveTo(z.x,z.y);else p.lineTo(z.x,z.y);
      }
      p.lineTo(q.x,h*.91);p.lineTo(w*.075,h*.91);p.closePath();
      const fill=p.createLinearGradient(0,q.y,0,h*.91);
      fill.addColorStop(0,'#e400383d');fill.addColorStop(1,'#e4003808');p.fillStyle=fill;p.fill();
      p.beginPath();
      for(let i=0;i<=50;i++){
        const z=point(Math.exp(Math.log(Math.max(1,value))*i/50));
        if(i===0)p.moveTo(z.x,z.y);else p.lineTo(z.x,z.y);
      }
      p.strokeStyle='#f52247';p.lineWidth=3;p.stroke();
    }
    if(state?.phase==='flying'){
      plane(q.x,q.y,now);
      if(state?.phase==='flying'&&!reduced&&Math.random()<dt*60){
        particles.push({x:q.x-28,y:q.y+4,vx:-60-Math.log(value)*10,vy:Math.random()*12-6,life:.5,color:'#91cfff'});
      }
    } else if(exploded!==crashFlash){
      exploded=crashFlash;
      if(!reduced) for(let i=0;i<55;i++){
        const a=Math.random()*Math.PI*2,s=50+Math.random()*150;
        particles.push({x:q.x,y:q.y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,life:1,color:i%2?'#ff5269':'#ffcb52'});
      }
    }
    particles=particles.filter(v=>v.life>0);
    particles.forEach(v=>{
      v.life-=dt;v.x+=v.vx*dt;v.y+=v.vy*dt;p.globalAlpha=clamp(v.life,0,1);
      p.fillStyle=v.color;p.beginPath();p.arc(v.x,v.y,Math.max(0,v.life)*4,0,Math.PI*2);p.fill();
    });p.globalAlpha=1;
    if(!reduced && now-crashFlash<400){p.fillStyle='rgba(255,40,60,.3)';p.fillRect(0,0,w,h);}
    else if(!reduced && now-cashFlash<220){p.fillStyle='rgba(40,255,150,.1)';p.fillRect(0,0,w,h);}
    $('multiplier').textContent=mult(value);
    $('hot').textContent=mult(value);
    $('multiplier').style.color=state?.phase==='crashed'?'#ff626f':value>=10?'#ff69c6':'#e9faff';
    const phase=state?.phase;
    const arena=document.querySelector('.arena');
    arena.dataset.phase=phase||'connecting';
    const remaining=state?Math.max(0,state.start-state.serverNow-(now-received)):0;
    const readout=arena.querySelector('.readout');
    readout.dataset.countdown=String(Math.ceil(remaining/1000));
    readout.style.setProperty('--wait-progress',clamp(remaining/5000*100,0,100)+'%');
    $('status').textContent=!online?'Disconnected':phase==='waiting'?'Waiting for next round':phase==='flying'?'Flying':'Crashed at '+mult(value);
    $('phaseText').textContent=!online?'Reconnect to play':phase==='waiting'?
      'Waiting for next round':phase==='flying'?'':'Flight crashed';
    syncEngine(value);drawCelebration(now,dt);requestAnimationFrame(frame);
  }
  window.addEventListener('resize',resize);resize();renderCards();poll();
  setInterval(poll,350);requestAnimationFrame(frame);
})();
