/* Original procedural music and effects. Audio starts after a user gesture. */
(() => {
  'use strict';
  const clamp = n => Math.max(0,Math.min(1,n));
  const hz = midi => 440*Math.pow(2,(midi-69)/12);
  class FlightAudio {
    constructor() {
      this.ctx=null;this.effects=false;this.music=false;
      this.fxVolume=.55;this.musicVolume=.45;this.timer=null;
      this.engine=null;this.nextNote=0;this.step=0;this.hidden=document.hidden;
      this.musicVoices=new Set();
      document.addEventListener('visibilitychange',()=>{
        this.hidden=document.hidden;
        if(this.hidden){
          this.stopEngine();this.stopScheduler();
          if(this.ctx){this.ramp(this.master.gain,0,.04);this.ctx.suspend().catch(()=>{});}
        } else if(this.ctx && (this.effects||this.music)){
          this.resume();
        }
      });
      // Some mobile browsers require another gesture after resuming a WebView.
      document.addEventListener('pointerdown',()=>{
        if(this.ctx?.state==='suspended' && !this.hidden && (this.effects||this.music)) this.resume();
      },{passive:true});
    }
    init() {
      if(this.ctx) return true;
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio) return false;
      try {
        this.ctx=new Audio();
        this.master=this.ctx.createGain();this.master.gain.value=0;this.master.connect(this.ctx.destination);
        this.fx=this.ctx.createGain();this.fx.gain.value=0;this.fx.connect(this.master);
        this.musicBus=this.ctx.createGain();this.musicBus.gain.value=0;this.musicBus.connect(this.master);
        this.noise=this.ctx.createBuffer(1,Math.floor(this.ctx.sampleRate*.7),this.ctx.sampleRate);
        const data=this.noise.getChannelData(0);
        for(let i=0;i<data.length;i++) data[i]=Math.random()*2-1;
        return true;
      } catch {this.ctx=null;return false;}
    }
    ramp(param,value,duration=.08) {
      const t=this.ctx.currentTime;
      if(param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
      else {param.cancelScheduledValues(t);param.setValueAtTime(param.value,t);}
      param.linearRampToValueAtTime(value,t+duration);
    }
    resume() {
      if(!this.ctx || this.hidden) return;
      this.ctx.resume().then(()=>{
        this.ramp(this.master.gain,.8);
        this.updateGains();
        if(this.music) this.startScheduler();
      }).catch(()=>{});
    }
    updateGains() {
      if(!this.ctx) return;
      this.ramp(this.fx.gain,this.effects?this.fxVolume*.8:0);
      this.ramp(this.musicBus.gain,this.music?this.musicVolume*.85:0);
    }
    setEffects(on) {
      if(on && !this.init()) return false;
      this.effects=on;
      if(on) this.resume();
      else {this.stopEngine();this.updateGains();}
      return true;
    }
    setMusic(on) {
      if(on && !this.init()) return false;
      this.music=on;
      if(on) this.resume();
      else {this.stopScheduler();this.updateGains();}
      return true;
    }
    setVolumes(fx,music) {
      this.fxVolume=clamp(fx);this.musicVolume=clamp(music);this.updateGains();
    }
    // Short envelopes prevent clicks at the beginning and end of each voice.
    voice(freq,start,duration,level,type,bus,cutoff=2200,pan=0) {
      const c=this.ctx,o=c.createOscillator(),g=c.createGain(),f=c.createBiquadFilter();
      o.type=type;o.frequency.value=freq;f.type='lowpass';f.frequency.value=cutoff;
      const end=start+duration,attack=Math.min(.045,duration*.2);
      g.gain.setValueAtTime(.0001,start);
      g.gain.exponentialRampToValueAtTime(Math.max(.0002,level),start+attack);
      g.gain.exponentialRampToValueAtTime(.0001,end);
      o.connect(f);f.connect(g);
      let stereo=null;
      if(c.createStereoPanner){stereo=c.createStereoPanner();stereo.pan.value=pan;g.connect(stereo);stereo.connect(bus);}
      else g.connect(bus);
      o.start(start);o.stop(end+.02);
      if(bus===this.musicBus) this.musicVoices.add(o);
      o.onended=()=>{this.musicVoices.delete(o);o.disconnect();f.disconnect();g.disconnect();stereo?.disconnect();};
    }
    hiss(start,duration,level,cutoff,bus) {
      const c=this.ctx,s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain();
      s.buffer=this.noise;f.type='lowpass';f.frequency.value=cutoff;
      g.gain.setValueAtTime(.0001,start);g.gain.exponentialRampToValueAtTime(level,start+.008);
      g.gain.exponentialRampToValueAtTime(.0001,start+duration);
      s.connect(f);f.connect(g);g.connect(bus);s.start(start);s.stop(start+duration+.01);
      if(bus===this.musicBus) this.musicVoices.add(s);
      s.onended=()=>{this.musicVoices.delete(s);s.disconnect();f.disconnect();g.disconnect();};
    }
    effect(name) {
      if(!this.effects || !this.ctx || this.hidden) return;
      const t=this.ctx.currentTime+.008,b=this.fx;
      if(name==='cash'){
        [76,83,88].forEach((n,i)=>this.voice(hz(n),t+i*.075,.32,.16,'sine',b,4800,i*.15-.15));
      } else if(name==='mega'){
        [72,76,79,84].forEach((n,i)=>this.voice(hz(n),t+i*.07,.38,.12,'triangle',b,3200,i*.15-.22));
      } else if(name==='crash'){
        this.hiss(t,.48,.22,850,b);this.voice(100,t,.42,.18,'triangle',b,420);
      } else if(name==='takeoff'){
        this.voice(185,t,.28,.1,'triangle',b,900);
        this.voice(280,t+.1,.23,.07,'sine',b,1400);
      } else if(name==='tap'){
        this.voice(520,t,.065,.045,'sine',b,1600);
      } else if(name==='bet'){
        this.voice(480,t,.09,.08,'sine',b,1800);
      } else if(name==='cancel'){
        this.voice(330,t,.11,.07,'sine',b,1400);
      }
    }
    updateFlight(value,flying) {
      if(!this.effects || !this.ctx || !flying || this.hidden){this.stopEngine();return;}
      const c=this.ctx,t=c.currentTime;
      if(!this.engine){
        const o=c.createOscillator(),g=c.createGain(),f=c.createBiquadFilter();
        o.type='triangle';o.frequency.value=65;f.type='lowpass';f.frequency.value=450;
        g.gain.value=0;o.connect(f);f.connect(g);g.connect(this.fx);o.start(t);
        this.engine={o,g,f};this.ramp(g.gain,.035,.18);
      }
      const intensity=clamp(Math.log(Math.max(1,value))/Math.log(100));
      this.engine.o.frequency.setTargetAtTime(65+125*intensity,t,.15);
    }
    stopEngine() {
      if(!this.engine) return;
      const {o,g,f}=this.engine;this.engine=null;
      const t=this.ctx.currentTime;
      this.ramp(g.gain,0,.09);o.stop(t+.1);
      o.onended=()=>{o.disconnect();f.disconnect();g.disconnect();};
    }
    // Eight bars of an original ambient synth pattern, scheduled on the audio clock.
    startScheduler() {
      if(this.timer || !this.music || this.hidden) return;
      this.nextNote=this.ctx.currentTime+.06;this.step=0;
      this.schedule();this.timer=setInterval(()=>this.schedule(),80);
    }
    stopScheduler() {
      if(this.timer){clearInterval(this.timer);this.timer=null;}
      if(this.ctx) for(const voice of this.musicVoices){
        try {voice.stop(this.ctx.currentTime+.04);} catch {}
      }
      this.musicVoices.clear();
    }
    schedule() {
      if(!this.ctx || !this.music || this.hidden) return;
      const c=this.ctx,beat=60/96,half=beat/2;
      const chords=[
        [50,57,60,65,69],[46,53,57,62,65],[43,50,53,58,62],[45,52,55,59,62]
      ];
      const pattern=[2,1,3,2,4,2,3,1];
      if(this.nextNote<c.currentTime-.2) this.nextNote=c.currentTime+.04;
      while(this.nextNote<c.currentTime+.25){
        const bar=Math.floor(this.step/8)%8,chord=chords[bar%4],pos=this.step%8,t=this.nextNote,b=this.musicBus;
        if(pos===0){
          chord.slice(1,4).forEach((n,i)=>this.voice(hz(n),t,beat*3.7,.045,'triangle',b,900,(i-1)*.45));
        }
        if(pos===0 || pos===4) this.voice(hz(chord[0]),t,beat*.85,.095,'sine',b,500);
        if(pos!==3 && pos!==7) {
          const note=chord[pattern[(pos+(bar>=4?2:0))%8]];
          this.voice(hz(note+12),t,half*.82,.032,'sine',b,2400,pos%2 ? .35 : -.35);
        }
        if(pos===2 || pos===6) this.hiss(t,.045,.014,3500,b);
        this.nextNote+=half;this.step=(this.step+1)%64;
      }
    }
  }
  window.FlightAudio=FlightAudio;
})();
