/* Dashboard journal: daily totals per standard. Local first, private account sync. */
(function(global){
  'use strict';
  const STANDARDS=[
    ['c-jam','C Jam Blues','blues'],['bags','Bag’s Groove','blues'],['blue-monk','Blue Monk','blues'],['tenor','Tenor Madness','blues'],['nows','Now’s the Time','blues'],
    ['so-what','So What','jazz'],['autumn','Autumn Leaves','jazz'],['mellow','In a Mellow Tone','jazz'],['softly','Softly, as in a Morning Sunrise','jazz'],['recorda','Recorda Me','jazz'],
    ['satin-doll','Satin Doll','bases'],['easy-to-love','Easy to Love','bases'],['solar','Solar','bases'],['fly-me','Fly Me to the Moon','bases'],['blue-moon','Blue Moon','bases']
  ].map(([id,name,group])=>({id,name,group}));
  const GROUPS={blues:{name:'Blues',color:'#4267db'},jazz:{name:'Jazz',color:'#11a994'},bases:{name:"Bases de l’improvisation",color:'#f1a649'}};
  const KEY='piano-active-listening-v1',TABLE='piano_active_listening_v1';
  const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,99}$/.test(s);
  const validDate=s=>{if(typeof s!=='string'||s<'1900-01-01'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T12:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;};
  const validUID=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const keyOf=(id,date)=>date+':'+id;
  function cleanEntry(r){
    if(!r||!validId(r.standardId)||!validDate(r.date)||!Number.isInteger(r.minutes)||r.minutes<0||r.minutes>1440||!Number.isFinite(Date.parse(r.editedAt)))return null;
    return {standardId:r.standardId,date:r.date,minutes:r.minutes,editedAt:new Date(r.editedAt).toISOString(),pending:r.pending===true};
  }
  function cleanEntries(raw){
    const out={};
    for(const entry of Object.values(raw||{})){const r=cleanEntry(entry);if(r){const k=keyOf(r.standardId,r.date);if(!out[k]||r.editedAt>=out[k].editedAt)out[k]=r;}}
    return out;
  }
  function cleanState(raw){
    const out={owner:validUID(raw?.owner)?raw.owner:null,buckets:{local:{}}};
    for(const [k,v] of Object.entries(raw?.buckets||{}))if(k==='local'||validUID(k))out.buckets[k]=cleanEntries(v);
    return out;
  }
  function mergeEntries(local,remote){
    const out={...local};
    for(const entry of Object.values(remote)){const k=keyOf(entry.standardId,entry.date),old=out[k];
      if(!old||entry.editedAt>old.editedAt||entry.editedAt===old.editedAt&&!entry.pending)out[k]=entry;
    }
    return out;
  }
  function asRows(entries){
    return Object.values(entries).filter(r=>r.minutes>0).map(r=>({id:'active:'+keyOf(r.standardId,r.date),track:'active',date:r.date,minutes:r.minutes,offPianoMinutes:r.minutes,title:STANDARDS.find(s=>s.id===r.standardId)?.name||r.standardId,standardId:r.standardId}));
  }
  const core={STANDARDS,GROUPS,keyOf,cleanEntry,cleanEntries,cleanState,mergeEntries,asRows};
  if(typeof module==='object'&&module.exports){module.exports=core;return;}
  let db;try{db=cleanState(JSON.parse(localStorage.getItem(KEY)||'null'));}catch{db=cleanState(null);}
  const bucket=()=>db.buckets[db.owner||'local']||(db.buckets[db.owner||'local']={});
  let opts=null,mode='daily',filter='all',selected='c-jam',timer=null,dailyKey='',historyKey='',syncState='local',syncTime='';
  const $=id=>document.getElementById(id);
  const rows=()=>asRows(bucket());
  const total=list=>list.reduce((n,r)=>n+r.minutes,0);
  const persist=()=>{try{localStorage.setItem(KEY,JSON.stringify(db));return true;}catch{return false;}};
  function renderStatus(){
    const el=$('active-status');if(!el)return;
    const pending=Object.values(bucket()).some(r=>r.pending);
    el.className='sub active-status'+(syncState==='error'?' active-error':'');
    el.textContent=syncState==='error'?'Synchronisation indisponible : les durées locales sont conservées.':syncState==='syncing'?'Synchronisation en cours…':pending?'Enregistré sur cet appareil · synchronisation en attente':syncState==='synced'?'Synchronisé avec ton accès Piano'+(syncTime?' · '+syncTime:''):'Données locales · connecte ton accès Piano pour synchroniser.';
  }
  function requestSync(){clearTimeout(timer);timer=setTimeout(()=>global.PianoCloudSync?.sync(),600);}
  function changed(){opts?.onChange?.();}
  function setMinutes(id,date,minutes){
    if(!validId(id)||!validDate(date)||date>opts.today()||!Number.isInteger(minutes)||minutes<0||minutes>1440)throw new Error('Choisis une date valide et une durée entière de 0 à 1 440 minutes.');
    const k=keyOf(id,date),old=bucket()[k];
    if((old?.minutes||0)===minutes)return;
    // Keep an explicit zero as a correction, not a deletion that an older device could resurrect.
    const ms=Math.max(Date.now(),(Date.parse(old?.editedAt)||0)+1);
    bucket()[k]={standardId:id,date,minutes,editedAt:new Date(ms).toISOString(),pending:true};
    if(!persist()){syncState='error';opts.notify('Stockage local indisponible : la saisie reste en mémoire.');}
    else opts.notify('Durée d’écoute enregistrée.');
    changed();requestSync();
  }
  function selectOwner(uid){
    if(!validUID(uid))throw new Error('Accès Piano invalide');
    if(db.owner===uid)return;
    if(!db.owner){db.buckets[uid]=mergeEntries(db.buckets[uid]||{},db.buckets.local||{});db.buckets.local={};}
    db.owner=uid;bucket();persist();dailyKey='';historyKey='';changed();
  }
  async function sync(client,uid){
    selectOwner(uid);syncState='syncing';renderStatus();
    try{
      const pending=Object.values(bucket()).filter(r=>r.pending);
      for(let i=0;i<pending.length;i+=200){
        const p_rows=pending.slice(i,i+200).map(r=>({standard_id:r.standardId,listening_date:r.date,minutes:r.minutes,edited_at:r.editedAt}));
        const {error}=await client.rpc('piano_save_active_listening',{p_user_id:uid,p_rows});if(error)throw error;
      }
      const remote={};
      for(let offset=0;;offset+=500){
        const {data,error}=await client.from(TABLE).select('standard_id,listening_date,minutes,edited_at').eq('user_id',uid).order('listening_date').order('standard_id').range(offset,offset+499);
        if(error)throw error;
        for(const raw of data||[]){const e=cleanEntry({standardId:raw.standard_id,date:raw.listening_date,minutes:raw.minutes,editedAt:raw.edited_at,pending:false});if(e)remote[keyOf(e.standardId,e.date)]=e;}
        if(!data||data.length<500)break;
      }
      if(db.owner!==uid)return;
      const previous=bucket(),merged=mergeEntries(previous,remote);
      // A newer edit made while the network request was running remains pending.
      db.buckets[uid]=merged;
      if(!persist())throw new Error('Local storage unavailable');
      syncState='synced';syncTime=new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
      if(JSON.stringify(previous)!==JSON.stringify(merged))changed();else renderStatus();
      if(Object.values(merged).some(r=>r.pending))requestSync();
    }catch(error){syncState='error';renderStatus();throw error;}
  }
  function onDisconnected(){syncState='local';syncTime='';renderStatus();}
  function exportRecords(){return {version:1,records:Object.values(bucket()).map(({pending,...r})=>r)};}
  function importRecords(raw){
    if(raw?.version!==1||!Array.isArray(raw.records))throw new Error('Journal d’écoute active incompatible.');
    const incoming=cleanEntries(raw.records),local=bucket();
    for(const [k,r] of Object.entries(incoming)){if(!local[k]||r.editedAt>local[k].editedAt)local[k]={...r,pending:true};}
    persist();changed();requestSync();
  }
  function setMode(newMode){mode=newMode;dailyKey='';historyKey='';render();}
  function render(){
    if(!opts)return;
    const dateEl=$('active-date');dateEl.min='1900-01-01';dateEl.max=opts.today();if(!validDate(dateEl.value)||dateEl.value>dateEl.max)dateEl.value=dateEl.max;
    const date=dateEl.value,all=rows(),summary=$('active-kpis'),sum=total(all),daily=total(all.filter(r=>r.date===date));
    summary.innerHTML=opts.kpi('Écoute du jour sélectionné',opts.hours(daily),opts.shortDate(date),true)+opts.kpi('Écoute cumulée',opts.hours(sum),'Toutes dates',true)+opts.kpi('Standards écoutés',String(new Set(all.map(r=>r.standardId)).size)+' / '+STANDARDS.length,'Au moins une durée renseignée')+opts.kpi('Jours d’écoute',String(new Set(all.map(r=>r.date)).size),'Toutes dates');
    $('active-group-summary').innerHTML=Object.entries(GROUPS).map(([id,g])=>{const amount=total(all.filter(r=>STANDARDS.some(s=>s.id===r.standardId&&s.group===id)));return '<div class="track-row"><div class="track-head"><strong><i class="dot" style="background:'+g.color+'"></i>'+g.name+'</strong><span>'+opts.hours(amount)+'</span></div><div class="progress"><div style="background:'+g.color+';width:'+(sum?100*amount/sum:0)+'%"></div></div></div>';}).join('');
    for(const el of document.querySelectorAll('[data-active-mode]'))el.setAttribute('aria-pressed',String(el.dataset.activeMode===mode));
    $('active-daily').classList.toggle('hidden',mode!=='daily');$('active-history').classList.toggle('hidden',mode!=='history');
    for(const el of document.querySelectorAll('[data-active-group]'))el.setAttribute('aria-pressed',String(el.dataset.activeGroup===filter));
    if(mode==='daily'){
      const key=date+'|'+filter;
      if(dailyKey!==key){
        const list=STANDARDS.filter(s=>filter==='all'||s.group===filter);
        $('active-daily-body').innerHTML=list.map(s=>'<tr><td><span class="active-standard" style="--standard-color:'+GROUPS[s.group].color+'"><b>'+opts.escapeHTML(s.name)+'</b><small>'+opts.escapeHTML(GROUPS[s.group].name)+'</small></span></td><td><input type="number" inputmode="numeric" min="0" max="1440" step="1" class="active-minutes" data-active-id="'+s.id+'" data-active-date="'+date+'" aria-label="Minutes pour '+opts.escapeHTML(s.name)+' le '+opts.shortDate(date)+'"></td><td class="active-total" data-active-total="'+s.id+'"></td></tr>').join('');
        dailyKey=key;
      }
      for(const input of $('active-daily-body').querySelectorAll('input')){
        const value=bucket()[keyOf(input.dataset.activeId,date)]?.minutes||0;
        if(document.activeElement!==input)input.value=value?String(value):'';
        input.placeholder='0';
      }
      for(const cell of $('active-daily-body').querySelectorAll('[data-active-total]'))cell.textContent=opts.hours(total(all.filter(r=>r.standardId===cell.dataset.activeTotal)));
    }else{
      const records=all.filter(r=>r.standardId===selected).sort((a,b)=>b.date.localeCompare(a.date));
      $('active-history-total').textContent=opts.hours(total(records));
      $('active-history-days').textContent=records.length+' jour(s) d’écoute';
      const key=selected+'|'+records.map(r=>r.date).join(',');
      if(historyKey!==key){
        $('active-history-body').innerHTML=records.map(r=>'<tr><td>'+opts.shortDate(r.date)+'</td><td><input type="number" inputmode="numeric" min="0" max="1440" step="1" class="active-minutes" data-active-date="'+r.date+'" data-active-id="'+selected+'" aria-label="Minutes le '+opts.shortDate(r.date)+'"></td><td><button class="btn secondary" type="button" data-active-edit="'+r.date+'">Modifier</button></td></tr>').join('');
        historyKey=key;
      }
      for(const input of $('active-history-body').querySelectorAll('input'))if(document.activeElement!==input)input.value=bucket()[keyOf(input.dataset.activeId,input.dataset.activeDate)]?.minutes??'';
      $('active-history-empty').classList.toggle('hidden',records.length>0);
      $('active-history-table').classList.toggle('hidden',!records.length);
    }
    renderStatus();
  }
  function attach(options){
    opts=options;
    $('active-date').value=opts.today();$('active-date').addEventListener('change',()=>{dailyKey='';render();});
    $('active-today').addEventListener('click',()=>{$('active-date').value=opts.today();dailyKey='';render();});
    for(const el of document.querySelectorAll('[data-active-mode]'))el.addEventListener('click',()=>setMode(el.dataset.activeMode));
    for(const el of document.querySelectorAll('[data-active-group]'))el.addEventListener('click',()=>{filter=el.dataset.activeGroup;dailyKey='';render();});
    $('active-standard-select').innerHTML=STANDARDS.map(s=>'<option value="'+s.id+'">'+opts.escapeHTML(s.name)+'</option>').join('');
    $('active-standard-select').addEventListener('change',e=>{selected=e.target.value;historyKey='';render();});
    $('view-active').addEventListener('change',e=>{
      const input=e.target;if(!input.matches('input[data-active-id]'))return;
      try{setMinutes(input.dataset.activeId,input.dataset.activeDate,input.value===''?0:Number(input.value));}
      catch(err){input.value=bucket()[keyOf(input.dataset.activeId,input.dataset.activeDate)]?.minutes||'';opts.notify(err.message);}
    });
    $('active-history-body').addEventListener('click',e=>{const el=e.target.closest('[data-active-edit]');if(!el)return;$('active-date').value=el.dataset.activeEdit;filter=STANDARDS.find(s=>s.id===selected).group;setMode('daily');$('active-daily-body').querySelector('[data-active-id="'+selected+'"]')?.focus();});
    window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue){try{db=cleanState(JSON.parse(e.newValue));changed();}catch{/* keep local data */}}});
    render();
  }
  global.PianoActiveListening={...core,rows,attach,render,sync,onDisconnected,exportRecords,importRecords,setMinutes};
})(globalThis);
