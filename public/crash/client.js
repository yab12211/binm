/* The server owns rounds, wagers and wallet balances. This client draws the flight. */
(() => {
  'use strict';
  const nodes=new Map();
  const $=id=>{if(!nodes.has(id)) nodes.set(id,document.getElementById(id));return nodes.get(id);};
  const fmt=n=>Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const mult=n=>Number(n||1).toFixed(2)+'x';
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  function makeIcon(name,fallback) {
    const icon=document.createElement('span');
    icon.className='control-icon';icon.setAttribute('aria-hidden','true');
    const symbol=document.createElement('span');
    symbol.className='g-icon';symbol.textContent=name;
    const plain=document.createElement('span');
    plain.className='g-fallback';plain.textContent=fallback;
    icon.append(symbol,plain);
    return icon;
  }
  // Show local fallbacks until the Google font has actually loaded.
  document.fonts?.load('20px "Material Symbols Outlined"','volume_off').then(faces=>{
    if(faces.length) document.documentElement.classList.add('material-ready');
  }).catch(()=>{});
  document.querySelector('.audio-options summary').replaceChildren(makeIcon('tune','⋯'));
  $('fairOpen').replaceChildren(makeIcon('verified','◇'),document.createTextNode('Fairness'));
  let token=sessionStorage.getItem('bingo_auth_token')||'', state=null, user=null;
  let received=0, online=false, polling=false, revision=0;
  let clockOffset=null, targetOffset=0;
  const audio=new FlightAudio();
  let lastFeed='',lastHistory='',toastTimer, crashFlash=0, cashFlash=0, previousPhase='';
  let celebrationUntil=0,confetti=[];
  const pending=new Map(), repeats=[null,null], cards=[];
  let lastSequence=0,streamId='';
  let flightView=null,flightFrom=1,flightTarget=1,flightAt=0,flightDuration=100,clockLive=false;
  function flightValue(now) {
    if(!flightView) return 1;
    if(flightView.phase!=='flying') return flightTarget;
    const t=clamp((now-flightAt)/flightDuration,0,1);
    return flightFrom+(flightTarget-flightFrom)*t;
  }
  function receiveFlight(frame) {
    if(!frame) return;
    const sameStream=flightView && frame.streamId===flightView.streamId;
    if(sameStream && frame.serverNow<=flightView.serverNow) return;
    if(sameStream && frame.id===flightView.id && flightView.phase==='flying' && frame.phase==='waiting') return;
    if(sameStream && frame.id===flightView.id && flightView.phase==='crashed' && frame.phase!=='crashed') return;
    const now=performance.now(),sameRound=sameStream && frame.id===flightView.id;
    const current=sameRound?flightValue(now):1;
    const previousPhase=sameRound?flightView.phase:'';
    flightView=frame;
    flightAt=now;
    flightDuration=clockLive?100:350;
    // Interpolate only between values already confirmed by the server.
    flightFrom=current;
    flightTarget=frame.phase==='flying'?Math.max(current,frame.multiplier):frame.multiplier;
    if(frame.phase==='crashed') {
      flightFrom=flightTarget;
      if(previousPhase==='flying') {crashFlash=now;audio.effect('crash');}
    }
    if(previousPhase!==frame.phase) {renderCards();poll();}
  }
  let clockSocket=null,clockRetry=null,clockStopped=false,retryDelay=500;
  function connectClock() {
    if(clockStopped || !('WebSocket' in window)) return;
    const protocol=location.protocol==='https:'?'wss:':'ws:';
    clockSocket=new WebSocket(protocol+'//'+location.host);
    clockSocket.onopen=()=>{
      retryDelay=500;
      clockSocket.send(JSON.stringify({type:'CRASH_SUBSCRIBE'}));
    };
    clockSocket.onmessage=event=>{
      try {
        const message=JSON.parse(event.data);
        if(message.type==='CRASH_CLOCK') {clockLive=true;receiveFlight(message.frame);}
      } catch {}
    };
    clockSocket.onclose=()=>{
      clockLive=false;
      if(clockStopped) return;
      clockRetry=setTimeout(connectClock,retryDelay);
      retryDelay=Math.min(10000,retryDelay*2);
    };
    clockSocket.onerror=()=>clockSocket.close();
  }
  window.addEventListener('pagehide',()=>{clockStopped=true;clearTimeout(clockRetry);clockSocket?.close();});
  window.addEventListener('pageshow',()=>{
    if(clockStopped){clockStopped=false;connectClock();}
  });
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const limits=()=>state?.limits||{enabled:true,min:1,max:100};
  function toast(text) {
    $('toast').textContent=text;
    $('toast').className='show'+(/^(Cashed out|Bet placed)/.test(text)?' confirmed':'');
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),2000);
  }
  let volumes={fx:55,music:45};
  try {volumes={...volumes,...JSON.parse(localStorage.getItem('aviator.audioVolumes')||'{}')};} catch {}
  $('fxVolume').value=volumes.fx;$('musicVolume').value=volumes.music;
  function applyVolume() {
    volumes={fx:Number($('fxVolume').value),music:Number($('musicVolume').value)};
    audio.setVolumes(volumes.fx/100,volumes.music/100);
    try {localStorage.setItem('aviator.audioVolumes',JSON.stringify(volumes));} catch {}
  }
  audio.setVolumes(volumes.fx/100,volumes.music/100);
  ['fxVolume','musicVolume'].forEach(id=>$(id).addEventListener('input',applyVolume));
  function updateAudioButton(id,on,label) {
    const button=$(id);button.classList.toggle('active',on);
    button.querySelector('.g-icon').textContent=id==='mute'?(on?'volume_up':'volume_off'):(on?'music_note':'music_off');
    button.setAttribute('aria-pressed',String(on));
    button.setAttribute('aria-label',(on?'Disable ':'Enable ')+label);
  }
  let soundPreference=true;
  try {soundPreference=localStorage.getItem('aviator.effects')!=='off';} catch {}
  function enableSoundOnGesture(event) {
    if(event.target.closest?.('#mute') || !soundPreference || audio.effects) return;
    if(audio.setEffects(true)) updateAudioButton('mute',true,'sound effects');
  }
  document.addEventListener('pointerdown',enableSoundOnGesture,{passive:true});
  document.addEventListener('keydown',enableSoundOnGesture);
  $('mute').onclick=()=>{
    if(!audio.setEffects(!audio.effects)) return toast('Audio is unavailable in this browser.');
    soundPreference=audio.effects;
    try {localStorage.setItem('aviator.effects',soundPreference?'on':'off');} catch {}
    updateAudioButton('mute',audio.effects,'sound effects');
    if(audio.effects) audio.effect('bet');
  };
  $('music').onclick=()=>{
    if(!audio.setMusic(!audio.music)) return toast('Audio is unavailable in this browser.');
    updateAudioButton('music',audio.music,'background music');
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
    online=false;dirty=true;stopRepeats();audio.stopEngine();
    $('connection').textContent=message;$('connection').classList.remove('connected');$('connection').classList.add('error');renderCards();
  }
  function accept(data,sent=performance.now()) {
    if(data.state.streamId!==streamId) {
      streamId=data.state.streamId||'';lastSequence=0;clockOffset=null;
    }
    if(data.state.sequence && data.state.sequence<lastSequence) return;
    lastSequence=data.state.sequence||lastSequence;
    const oldId=state?.id,oldPhase=previousPhase;
    if(!online) dirty=true;
    state=data.state;user=data.user;received=performance.now();online=true;previousPhase=state.phase;
    if(!limits().enabled && repeats.some(Boolean)) {
      stopRepeats();
      toast('New Aviator bets are paused.');
    }
    receiveFlight(state);
    const sample=state.serverNow-(sent+received)/2;
    if(clockOffset===null || !oldId) clockOffset=sample;
    targetOffset=sample;
    $('connection').textContent='Connected · '+(user?.username||'Player')+' · Bonus '+fmt(user?.bonusBalance)+' ETB';
    $('connection').classList.remove('error');$('connection').classList.add('connected');
    $('balance').textContent=fmt(user?.balance);
    $('commitment').textContent=state.commitment;
    if(state.last){
      $('reveal').textContent=state.last.seed;$('lastCommitment').textContent=state.last.commitment;
      $('verification').textContent=mult(state.last.crash)+' · client: '+state.last.clientSeed;
    }
    if(oldId===state.id && oldPhase==='waiting' && state.phase==='flying') audio.effect('takeoff');
    if(oldId===state.id && state.slots.some((s,i)=>s?.state==='won' && cards[i].lastState!=='won')){
      cashFlash=performance.now();audio.effect('cash');
      const big=state.slots.find((s,i)=>s?.state==='won' && s.exit>=10 && cards[i].lastState!=='won');
      if(big) celebrate(big.payout);
    }
    renderCards();renderFeed();renderHistory();
    // Auto bet runs while this page is open and stops on connection errors.
    repeats.forEach((r,i)=>{
      if(!r || pending.has(i) || pending.has('next'+i)) return;
      if(state.phase==='waiting' && !state.slots[i]) submit(i,'place',r,true);
      else if(state.phase!=='waiting' && !state.nextSlots?.[i]) submit(i,'queue',r,true);
    });
  }
  async function poll() {
    if(polling) return;
    polling=true;const rev=revision;
    try {
      if(!await authenticate()){
        offline('Open Aviator from the Telegram bot to play.');return;
      }
      const sent=performance.now();
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),5000);
      let res;
      try {
        res=await fetch('/api/crash/state',{signal:controller.signal,headers:{Authorization:'Bearer '+token}});
      } finally { clearTimeout(timeout); }
      const data=await res.json();
      if(rev!==revision) return;
      if(res.status===401){token='';sessionStorage.removeItem('bingo_auth_token');}
      if(!res.ok||!data.ok) throw new Error(data.reason||'Connection failed.');
      accept(data,sent);
    } catch(error) {
      // A single missed poll can happen in a Telegram WebView.
      if(rev===revision && (!online || performance.now()-received>5000))
        offline(error.message||'Connection lost.');
    }
    finally {polling=false;}
  }
  async function submit(i,action,config=null,automatic=false) {
    const nextAction=action==='queue'||action==='cancelNext';
    const pendingKey=nextAction?'next'+i:i;
    if(!online||!state||pending.has(pendingKey)) return false;
    if((action==='place'||action==='queue') && performance.now()<celebrationUntil && !automatic){
      toast('Celebration in progress.');return false;
    }
    if((action==='place'||action==='queue') && !config){
      const c=cards[i],stake=Number(c.amount.value),target=c.auto.checked?Number(c.target.value):null;
      if(!Number.isFinite(stake)||stake<limits().min||stake>limits().max) {
        toast('Bet must be '+limits().min+' to '+limits().max+' ETB.');return false;
      }
      if(target!==null && (!Number.isFinite(target)||target<1.01||target>1000)){
        toast('Choose an auto cash out from 1.01x to 1000x.');return false;
      }
      config={stake:Math.round(stake*100)/100,target:target===null?null:Math.round(target*100)/100};
      config.repeat=c.repeat.checked;
    }
    if(action==='cancel'||action==='cancelNext'){
      repeats[i]=null;cards[i].repeat.checked=false;
    }
    pending.set(pendingKey,action);revision++;renderCards();
    // Immediate feedback while the server confirms the action.
    if(!automatic) audio.effect('tap');
    try {
      const sent=performance.now();
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),10000);
      let res;
      try {
      res=await fetch('/api/crash/action',{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({action,slot:i,roundId:state.id,nextRoundId:state.nextId,stake:config?.stake,target:config?.target})
      });
      } finally { clearTimeout(timeout); }
      const data=await res.json();
      if(!res.ok||!data.ok) throw new Error(data.reason||'Action failed.');
      if((action==='place'||action==='queue') && !automatic && config?.repeat && cards[i].repeat.checked)
        repeats[i]={stake:config.stake,target:config.target};
      accept(data,sent);
      if((action==='place'||action==='queue') && !reduced) {
        const button=action==='queue'?cards[i].next:cards[i].action;
        button.animate?.([{transform:'scale(1)'},{transform:'scale(.96)'},
          {transform:'scale(1.045)'},{transform:'scale(1)'}],{duration:320,easing:'ease-out'});
      }
      if(action==='place' || action==='cancel') audio.effect(action==='place'?'bet':'cancel');
      if(action==='cash') toast('Cashed out · +'+fmt(data.state.slots[i]?.payout)+' ETB');
      else if(action==='cancel'||action==='cancelNext') toast('Bet cancelled.');
      else if(action==='queue' && !automatic) toast('Next round bet queued.');
      else if(!automatic) toast('Bet placed.');
      return true;
    } catch(error) {
      if(automatic && /round changed/i.test(error.message || '')) return false;
      if(action==='place'||action==='queue'){repeats[i]=null;cards[i].repeat.checked=false;}
      toast(error instanceof TypeError || error.name==='AbortError'
        ? 'Connection interrupted. Checking bet status…' : error.message||'Action failed.');return false;
    } finally {pending.delete(pendingKey);renderCards();poll();}
  }
  for(let i=0;i<2;i++){
    const el=document.createElement('article');el.className='bet-card';
    el.innerHTML='<div class="card-head"><h3>Bet '+(i+1)+'</h3><span class="slot-state">Ready</span></div>'+
      '<div class="stake-stepper"><button class="minus" type="button" aria-label="Decrease bet">−</button>'+
      '<input class="amount" aria-label="Bet '+(i+1)+' amount in ETB" type="number" min="1" max="100" step=".01" value="'+(i?5:10)+'">'+
      '<button class="plus" type="button" aria-label="Increase bet">+</button></div>'+
      '<button class="action">Bet</button>'+
      '<button class="next-action" type="button" hidden>Bet next round</button>'+
      '<label class="check auto-bet-control"><input class="repeat" type="checkbox"> Auto bet</label>'+
      '<details class="bet-options"><summary>Options</summary>'+
      '<div class="quick"></div><label class="check"><input class="auto" type="checkbox"> Auto cash out</label>'+
      '<div class="field target-field" hidden><label>Target multiplier</label>'+
      '<div class="target-stepper"><button class="target-minus" type="button" aria-label="Decrease auto cash out">−</button>'+
      '<input class="target" aria-label="Auto cash out multiplier" type="number" min="1.01" max="1000" step=".01" value="2.00">'+
      '<button class="target-plus" type="button" aria-label="Increase auto cash out">+</button></div></div></details>';
    $('bets').append(el);
    const q=s=>el.querySelector(s);
    q('.minus').replaceChildren(makeIcon('remove','−'));
    q('.plus').replaceChildren(makeIcon('add','+'));
    q('.target-minus').replaceChildren(makeIcon('remove','−'));
    q('.target-plus').replaceChildren(makeIcon('add','+'));
    q('.bet-options summary').replaceChildren(makeIcon('tune','≡'),document.createTextNode('Options'));
    const c={el,amount:q('.amount'),auto:q('.auto'),target:q('.target'),action:q('.action'),
      label:q('.slot-state'),repeat:q('.repeat'),next:q('.next-action'),lastState:null};
    c.auto.onchange=()=>q('.target-field').hidden=!c.auto.checked;
    c.repeat.onchange=()=>{
      if(!c.repeat.checked) {repeats[i]=null;return;}
      const active=state?.nextSlots?.[i]||state?.slots?.[i];
      if(active) {
        repeats[i]={stake:active.stake,target:active.target};
      } else {
        toast(state?.phase==='waiting'?'Press Bet to start auto bet.':'Press Next bet to start auto bet.');
      }
    };
    const adjustTarget=delta=>{
      c.target.value=clamp((Number(c.target.value)||2)+delta,1.01,1000).toFixed(2);
    };
    q('.target-minus').onclick=()=>adjustTarget(-.1);
    q('.target-plus').onclick=()=>adjustTarget(.1);
    q('.minus').onclick=()=>{c.amount.value=clamp((Number(c.amount.value)||limits().min)-1,limits().min,limits().max).toFixed(2);};
    q('.plus').onclick=()=>{c.amount.value=clamp((Number(c.amount.value)||limits().min)+1,limits().min,limits().max).toFixed(2);};
    ['+1','+5','+10','+50','Max','½','2x'].forEach(label=>{
      const b=document.createElement('button');b.textContent=label;
      b.onclick=()=>{
        let n=Number(c.amount.value)||0;
        n=label==='Max'?limits().max:label==='½'?n/2:label==='2x'?n*2:n+Number(label.slice(1));
        c.amount.value=clamp(n,limits().min,limits().max).toFixed(2);
      };q('.quick').append(b);
    });
    c.action.onclick=()=>{
      const b=state?.slots[i];
      submit(i,b?.state==='queued'?'cancel':b?.state==='live'?'cash':'place');
    };
    c.next.onclick=()=>submit(i,state?.nextSlots?.[i]?'cancelNext':'queue');
    cards.push(c);
  }
  function renderCards() {
    const rule=limits();
    $('bettingNotice').hidden=rule.enabled;
    $('bettingNotice').textContent=rule.enabled?'':'New bets are paused. Existing bets can still cash out.';
    cards.forEach((c,i)=>{
      const b=state?.slots[i],locked=['queued','live'].includes(b?.state);
      const next=state?.nextSlots?.[i], nextMode=Boolean(state && state.phase!=='waiting');
      const editable=online && rule.enabled && (nextMode?!next&&!pending.has('next'+i):!locked&&!pending.has(i));
      if(c.amount.min!==String(rule.min)||c.amount.max!==String(rule.max)) {
        c.amount.min=String(rule.min);c.amount.max=String(rule.max);
        c.amount.value=clamp(Number(c.amount.value)||rule.min,rule.min,rule.max).toFixed(2);
      }
      [c.amount,c.auto,c.target,...c.el.querySelectorAll('.quick button, .stake-stepper button, .target-stepper button')].forEach(x=>x.disabled=!editable);
      c.repeat.disabled=!c.repeat.checked && (!online||!rule.enabled||pending.has(i)||pending.has('next'+i));
      c.action.className='action'+(b?.state==='live'?' cash':b?.state==='queued'?' cancel':'');
      const sending=pending.get(i);
      c.action.classList.toggle('sending',Boolean(sending));
      c.action.setAttribute('aria-busy',String(Boolean(sending)));
      c.action.textContent=sending==='cash'?'Cashing out…':sending==='place'?'Placing…':
        sending==='cancel'?'Cancelling…':b?.state==='queued'?'Cancel':b?.state==='live'?'Cash Out':'Bet';
      const clockMatches=!flightView || flightView.id===state?.id;
      const cashClosed=b?.state==='live' && flightView?.id===state?.id && flightView.phase==='crashed';
      c.action.disabled=!online||!clockMatches||cashClosed||pending.has(i)||!(b?.state==='queued'||b?.state==='live'||editable);
      c.action.hidden=nextMode && b?.state!=='live';
      c.next.hidden=!nextMode;
      c.next.disabled=!online||pending.has('next'+i)||(!next&&!rule.enabled);
      c.next.textContent=pending.has('next'+i)?'Updating…':next?'Cancel':'Next bet';
      c.next.setAttribute('aria-label',next?'Cancel next round bet':'Bet next round');
      c.next.classList.toggle('queued',Boolean(next));
      c.label.textContent=b?.state==='won'?'Won '+mult(b.exit):b?.state==='lost'?'Crashed':b?.state||'Ready';
      c.lastState=b?.state||null;
    });
    updateCashAmounts(performance.now());
  }
  function updateCashAmounts(now) {
    if(!online || flightView?.phase!=='flying' || flightView.id!==state?.id) return;
    // Match the multiplier shown on the flight display and the server's cent rounding.
    const shown=Math.floor((flightValue(now)+1e-9)*100)/100;
    cards.forEach((c,i)=>{
      const bet=state.slots[i];
      if(bet?.state!=='live' || pending.has(i)) return;
      const payout=Math.floor(Math.round(bet.stake*100)*Math.round(shown*100)/100)/100;
      const amount=fmt(payout)+' ETB';
      if(c.action.dataset.cashAmount!==amount || !c.action.querySelector('.action-amount')) {
        const title=document.createElement('span');title.className='action-title';title.textContent='Cash Out';
        const value=document.createElement('span');value.className='action-amount';value.textContent=amount;
        c.action.replaceChildren(title,value);
        c.action.dataset.cashAmount=amount;
      }
    });
  }
  function renderFeed() {
    const key=JSON.stringify(state.feed);if(key===lastFeed) return;lastFeed=key;
    $('feedList').replaceChildren();
    state.feed.forEach(b=>{
      const row=document.createElement('div');row.className='feed-row';
      const name=document.createElement('span');name.textContent=b.simulated?b.name+' · ':b.own?'You':b.name;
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
    audio.effect('mega');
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
  let w=1,h=1,particles=[],backdrop,plain,trailFill,dirty=true;
  let planeSprite=null,trailPath=null,trailIndex=0;
  const arena=document.querySelector('.arena'),readout=arena.querySelector('.readout');
  function makePlaneSprite() {
    // The plane body is static. Draw it once at twice the logical resolution.
    const sprite=document.createElement('canvas');
    sprite.width=200;sprite.height=120;
    const pen=sprite.getContext('2d');
    pen.scale(2,2);pen.translate(50,30);
    pen.fillStyle='#f42243';pen.beginPath();pen.moveTo(-35,-2);pen.lineTo(-39,-19);pen.lineTo(-31,-19);
    pen.lineTo(-19,-5);pen.quadraticCurveTo(4,-13,24,-8);pen.quadraticCurveTo(36,-5,37,0);
    pen.quadraticCurveTo(28,9,2,8);pen.lineTo(-34,3);pen.closePath();pen.fill();
    pen.fillStyle='#c81032';pen.beginPath();pen.moveTo(-7,0);pen.lineTo(-20,21);pen.lineTo(-5,20);pen.lineTo(14,1);pen.closePath();pen.fill();
    pen.fillStyle='#ff5870';pen.beginPath();pen.moveTo(-5,-3);pen.lineTo(-17,-16);pen.lineTo(-5,-16);pen.lineTo(11,-4);pen.closePath();pen.fill();
    pen.fillStyle='#f5d4d9';pen.beginPath();pen.ellipse(21,-5,7,2.7,-.1,0,Math.PI*2);pen.fill();
    return sprite;
  }
  function resetTrail() {
    const start=point(0);
    trailPath=new Path2D();trailPath.moveTo(start.x,start.y);trailIndex=0;
  }
  function getTrail(progress,q) {
    const index=Math.floor(progress*256);
    if(!trailPath || index<trailIndex) resetTrail();
    // Extend the cached curve only when the plane crosses the next segment.
    while(trailIndex<index) {
      const z=point(++trailIndex/256);
      trailPath.lineTo(z.x,z.y);
    }
    const line=new Path2D(trailPath);
    line.lineTo(q.x,q.y);
    return line;
  }
  function resize(){
    const r=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,1.5);
    w=Math.max(1,r.width);h=Math.max(1,r.height);canvas.width=w*d;canvas.height=h*d;p.setTransform(d,0,0,d,0,0);
    // Cache the static background at the canvas resolution.
    plain=document.createElement('canvas');plain.width=canvas.width;plain.height=canvas.height;
    const base=plain.getContext('2d');base.scale(d,d);
    const g=base.createLinearGradient(0,0,0,h);g.addColorStop(0,'#171719');g.addColorStop(1,'#101011');
    base.fillStyle=g;base.fillRect(0,0,w,h);
    backdrop=document.createElement('canvas');backdrop.width=canvas.width;backdrop.height=canvas.height;
    const rays=backdrop.getContext('2d');rays.scale(d,d);rays.drawImage(plain,0,0,w,h);
    const ox=w*.075,oy=h*.91,rayLength=Math.hypot(w,h)*1.3;
    rays.fillStyle='#ffffff0b';
    for(let i=0;i<12;i++){
      const a=-Math.PI/2+i*Math.PI/24;
      rays.beginPath();rays.moveTo(ox,oy);
      rays.lineTo(ox+Math.cos(a)*rayLength,oy+Math.sin(a)*rayLength);
      rays.lineTo(ox+Math.cos(a+.065)*rayLength,oy+Math.sin(a+.065)*rayLength);rays.closePath();rays.fill();
    }
    trailFill=p.createLinearGradient(0,0,0,h*.91);
    trailFill.addColorStop(0,'#e400383d');trailFill.addColorStop(1,'#e4003808');
    resetTrail();dirty=true;
  }
  function progressFor(v){
    const t=(Math.sqrt(.16**2+.008*Math.log(Math.max(1,v)))-.16)/.004;
    return clamp(1-Math.exp(-t/7),0,.96);
  }
  function point(x){
    return {x:w*(.075+.89*x),y:h*(.91-.78*x**1.75)};
  }
  function plane(x,y,now,progress) {
    const bank=Math.atan2(-h*.78*1.75*Math.pow(progress,.75),w*.89);
    p.save();p.translate(x,y);p.rotate(bank*.6-.08);p.scale(clamp(w/620,.68,1.1),clamp(w/620,.68,1.1));
    if(!planeSprite) planeSprite=makePlaneSprite();
    p.drawImage(planeSprite,-50,-30,100,60);
    p.fillStyle='#dbeaff99';p.beginPath();p.ellipse(37,0,2,4+Math.abs(Math.sin(now*.035))*12,0,0,Math.PI*2);p.fill();p.restore();
  }
  let previous=performance.now(),exploded=0,cashBurst=0,lastRound='';
  let paintPhase='',trailTime=0,uiTime=0,audioTime=0;
  function text(id,value) {
    const el=$(id);if(el.textContent!==value) el.textContent=value;
  }
  function paint(now,dt,phase,value) {
    const progress=progressFor(value),q=point(progress);
    if(cashFlash && cashBurst!==cashFlash) {
      cashBurst=cashFlash;
      if(!reduced) for(let i=0;i<24;i++) {
        const a=i*Math.PI*2/24,s=45+Math.random()*85;
        particles.push({x:q.x,y:q.y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,
          life:.55,color:i%2?'#62f5ae':'#d0ffdf'});
      }
    }
    p.drawImage(phase==='flying'||phase==='crashed'?backdrop:plain,0,0,w,h);
    if(phase==='flying'||phase==='crashed'){
      const line=getTrail(progress,q);
      const start=point(0);
      const fill=new Path2D(line);
      fill.lineTo(q.x,h*.91);fill.lineTo(start.x,h*.91);fill.closePath();
      p.fillStyle=trailFill;p.fill(fill);
      p.strokeStyle='#f52247';p.lineWidth=3;p.lineJoin='round';p.stroke(line);
    }
    if(phase==='flying'){
      plane(q.x,q.y,now,progress);
      if(!reduced){
        trailTime+=dt;
        while(trailTime>=1/30 && particles.length<80){
          trailTime-=1/30;
          particles.push({x:q.x-25,y:q.y+3,vx:-55-Math.log(Math.max(1,value))*9,
            vy:Math.random()*10-5,life:.45,color:'#e5d8d4'});
        }
        trailTime=Math.min(trailTime,1/30);
      }
    } else if(phase==='crashed' && crashFlash && exploded!==crashFlash){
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
    if(!reduced && crashFlash && now-crashFlash<400){
      p.fillStyle='rgba(255,40,60,'+(.3*(1-(now-crashFlash)/400))+')';p.fillRect(0,0,w,h);
    } else if(!reduced && cashFlash && now-cashFlash<220){
      p.fillStyle='rgba(40,255,150,.1)';p.fillRect(0,0,w,h);
    }
  }
  function frame(now) {
    const dt=clamp((now-previous)/1000,0,.05);previous=now;
    if(online && now-received>5000) offline('Connection delayed. Reconnecting…');
    // Slew clock corrections so network jitter cannot jerk the flight backwards.
    if(clockOffset!==null) clockOffset+=clamp(targetOffset-clockOffset,-dt*180,dt*180);
    const phase=flightView?.phase||state?.phase||'connecting';
    const visualRound=flightView?.id||state?.id;
    if(visualRound!==lastRound || phase==='waiting'){
      lastRound=visualRound||'';particles=[];trailTime=0;
    }
    const value=flightView?flightValue(now):(state?.multiplier||1);
    if((online && phase==='flying') || particles.length || dirty || phase!==paintPhase ||
       (crashFlash && now-crashFlash<420) || (cashFlash && now-cashFlash<240)){
      paint(now,dt,phase,value);paintPhase=phase;dirty=false;
    }
    const display=mult(phase==='flying'?Math.floor((value+1e-9)*100)/100:value);
    text('multiplier',display);
    if(arena.dataset.phase!==phase) arena.dataset.phase=phase;
    if(now-uiTime>=50){
      uiTime=now;
      updateCashAmounts(now);
      const remaining=state && clockOffset!==null?Math.max(0,state.start-(now+clockOffset)):0;
      const count=String(Math.ceil(remaining/1000));
      if(readout.dataset.countdown!==count) readout.dataset.countdown=count;
      if(phase==='waiting') readout.style.setProperty('--wait-progress',clamp(remaining/5000*100,0,100)+'%');
      text('status',!online?'Disconnected':phase==='waiting'?'Waiting for next round':phase==='flying'?'Flying':'Crashed at '+display);
      text('phaseText',!online?'Reconnect to play':phase==='waiting'?'Waiting for next round':phase==='flying'?'':'Flight crashed');
    }
    if(now-audioTime>=100){
      audioTime=now;audio.updateFlight(value,online && phase==='flying');
    }
    drawCelebration(now,dt);requestAnimationFrame(frame);
  }
  window.addEventListener('resize',resize);resize();renderCards();poll();connectClock();
  setInterval(poll,350);requestAnimationFrame(frame);
})();
