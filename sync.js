/* Синхронизация данных кабинетов (localStorage 'school_v1') с общей базой Supabase.
   Подключается в <head> каждого кабинета ДО его основного скрипта, после config.js.
   Как работает:
   1) при открытии страницы синхронно скачивает все записи из базы и кладёт их в localStorage,
      поэтому кабинет стартует уже с общими данными;
   2) когда кабинет сохраняет данные (localStorage.setItem), находим изменённые записи и отправляем только их;
   3) каждые несколько секунд забираем чужие изменения и обновляем экран, если человек сейчас ничего не вводит.
   Каждая запись массива (users, lessons, messages, ...) — отдельная строка таблицы records (col, id).
   Остальные поля верхнего уровня (settings и т.п.) — строки col='_v'. Пустые массивы помнятся строками col='_k'. */
(function(){
  'use strict';
  var CFG=window.SCHOOL_SYNC||{};
  var KEY='school_v1',TABLE=(CFG.url||'').replace(/\/+$/,'')+'/rest/v1/records',POLL=CFG.pollMs||4000;
  var SKIP={savedAt:1};
  var LS=window.localStorage,origSet=Storage.prototype.setItem;
  var st={ok:false,err:'',lastOk:0,pending:0};
  if(!CFG.url||!CFG.key){console.warn('[sync] нет настроек базы — работаем только на этом устройстве');return}

  /* ---------- строки <-> объект ---------- */
  function explode(o){ // объект кабинета -> Map(ключ -> {col,id,data,s})
    var m=new Map();if(!o||typeof o!=='object')return m;
    Object.keys(o).forEach(function(k){if(SKIP[k])return;var v=o[k];
      if(Array.isArray(v)&&v.every(function(x){return x&&typeof x==='object'&&x.id!=null})){
        m.set('_k|'+k,{col:'_k',id:k,data:'array'});
        v.forEach(function(x,i){var id=String(x.id);m.set(k+'|'+id,{col:k,id:id,data:x,i:i})});
      }else m.set('_v|'+k,{col:'_v',id:k,data:v===undefined?null:v});
    });
    m.forEach(function(r){r.s=JSON.stringify(r.data)});
    return m;
  }
  function implode(rows){ // строки базы -> объект кабинета
    var o={},arr={};
    rows.forEach(function(r){if(r.deleted||svc(r))return;
      if(r.col==='_k'){if(!o[r.id])o[r.id]=[];return}
      if(r.col==='_v'){o[r.id]=r.data;return}
      (arr[r.col]=arr[r.col]||[]).push(r)});
    Object.keys(arr).forEach(function(c){o[c]=arr[c].sort(bySeq).map(function(r){return r.data})});
    return o;
  }
  function svc(r){return r.col.charAt(0)==='~'} // отчёты об ошибках и т.п., не данные кабинета
  function bySeq(a,b){return (a.seq||0)-(b.seq||0)||(a.id<b.id?-1:a.id>b.id?1:0)}

  /* ---------- сеть ---------- */
  function headers(x,extra){x.setRequestHeader('apikey',CFG.key);x.setRequestHeader('Content-Type','application/json');
    if(!/^sb_/.test(CFG.key))x.setRequestHeader('Authorization','Bearer '+CFG.key);
    for(var h in (extra||{}))x.setRequestHeader(h,extra[h])}
  function call(method,qs,body,extra){return new Promise(function(res,rej){var x=new XMLHttpRequest();
    x.open(method,TABLE+qs,true);headers(x,extra);x.timeout=20000;
    x.onload=function(){if(x.status>=200&&x.status<300){try{res(x.responseText?JSON.parse(x.responseText):null)}catch(e){res(null)}}else rej(new Error(x.status+' '+x.responseText.slice(0,200)))};
    x.onerror=function(){rej(new Error('нет связи'))};x.ontimeout=function(){rej(new Error('таймаут'))};
    x.send(body?JSON.stringify(body):null)})}

  /* ---------- состояние ---------- */
  var snap=new Map();   // что, по нашим данным, сейчас у кабинета в памяти (ключ -> строка JSON)
  var seqOf=new Map();  // порядок записей в массивах
  var pendingRemote=new Map(); // чужие изменения, ещё не показанные кабинету
  var since=null;       // максимальный updated_at, который мы видели
  var queue=Promise.resolve(),busy=0;
  function rk(r){return r.col+'|'+r.id}
  function seen(r){if(r.updated_at&&(!since||r.updated_at>since))since=r.updated_at}

  /* ---------- 1. первая загрузка (синхронно, до старта кабинета) ---------- */
  (function initial(){
    var all=[],from=0,PAGE=1000;
    try{
      for(;;){var x=new XMLHttpRequest();x.open('GET',TABLE+'?select=col,id,data,deleted,seq,updated_at&col=not.like.~*&order=col,id',false);
        headers(x,{Range:from+'-'+(from+PAGE-1),'Range-Unit':'items'});x.send(null);
        if(x.status<200||x.status>=300)throw new Error(x.status+' '+x.responseText.slice(0,200));
        var page=JSON.parse(x.responseText||'[]');all=all.concat(page);if(page.length<PAGE)break;from+=PAGE}
      all.forEach(function(r){seen(r);if(r.deleted||svc(r))return;snap.set(rk(r),JSON.stringify(r.data));if(r.seq!=null)seqOf.set(rk(r),r.seq)});
      if(all.some(function(r){return !r.deleted&&!svc(r)})){
        var o=implode(all),old=null;try{old=JSON.parse(LS.getItem(KEY))}catch(e){}
        if(old&&old.savedAt)o.savedAt=old.savedAt;
        origSet.call(LS,KEY,JSON.stringify(o));
      }else{LS.removeItem(KEY)} // база пуста: кабинет создаст демо-данные и отправит их
      st.ok=true;st.lastOk=Date.now();
    }catch(e){
      st.ok=false;st.err=String(e.message||e);console.error('[sync] не удалось загрузить данные из базы',e);
      // без связи стартуем с тем, что есть на устройстве; изменения отправятся, когда связь появится
      try{snap=new Map();var cur=JSON.parse(LS.getItem(KEY));explode(cur).forEach(function(r,k){snap.set(k,r.s)});
        initialFailed=true}catch(_){}
    }
  })();
  var initialFailed=initialFailed||false;

  /* ---------- 2. отправка своих изменений ---------- */
  function onSave(v){var o;try{o=JSON.parse(v)}catch(e){return}
    var rows=explode(o),out=[],now=Date.now();
    rows.forEach(function(r,k){if(snap.get(k)===r.s)return;
      var seq=seqOf.has(k)?seqOf.get(k):(r.i!=null?now*1000+r.i:0);seqOf.set(k,seq);
      out.push({col:r.col,id:r.id,data:r.data,deleted:false,seq:seq})});
    snap.forEach(function(s,k){if(!rows.has(k)){var p=k.indexOf('|');out.push({col:k.slice(0,p),id:k.slice(p+1),data:null,deleted:true,seq:seqOf.get(k)||0})}});
    snap=new Map();rows.forEach(function(r,k){snap.set(k,r.s)});
    if(out.length)push(out);
  }
  var outbox=[];
  function push(rows){outbox=outbox.concat(rows);st.pending=outbox.length;badge();enqueue(flush)}
  function flush(){if(!outbox.length)return Promise.resolve();
    var batch=outbox;outbox=[];
    // одна строка на ключ — последняя версия
    var m=new Map();batch.forEach(function(r){m.set(rk(r),r)});var list=Array.from(m.values());
    var chunks=[];for(var i=0;i<list.length;i+=200)chunks.push(list.slice(i,i+200));
    return chunks.reduce(function(p,c){return p.then(function(){return call('POST','?on_conflict=col,id',c,{Prefer:'resolution=merge-duplicates,return=minimal'})})},Promise.resolve())
      .then(function(){st.ok=true;st.err='';st.lastOk=Date.now();st.pending=outbox.length;badge()})
      .catch(function(e){outbox=list.concat(outbox);st.ok=false;st.err=String(e.message||e);st.pending=outbox.length;badge();console.error('[sync] отправка не удалась, повторим',e)});
  }
  Storage.prototype.setItem=function(k,v){origSet.call(this,k,v);if(this===LS&&k===KEY){try{onSave(v)}catch(e){console.error('[sync]',e)}}};
  function enqueue(fn){busy++;queue=queue.then(fn).catch(function(e){console.error('[sync]',e)}).then(function(){busy--});return queue}

  /* ---------- 3. получение чужих изменений ---------- */
  function pull(){
    var q='?select=col,id,data,deleted,seq,updated_at&order=updated_at.asc&limit=1000';
    if(since){var t=new Date(new Date(since).getTime()-15000).toISOString();q+='&updated_at=gt.'+encodeURIComponent(t)}
    return call('GET',q).then(function(rows){st.ok=true;st.err='';st.lastOk=Date.now();
      (rows||[]).forEach(function(r){seen(r);if(svc(r))return;var k=rk(r);if(r.seq!=null)seqOf.set(k,r.seq);
        var cur=snap.get(k);if(r.deleted?cur===undefined:cur===JSON.stringify(r.data)){pendingRemote.delete(k);return}
        pendingRemote.set(k,r)});
      badge();tryApply();
    }).catch(function(e){st.ok=false;st.err=String(e.message||e);badge()});
  }
  function cabinetBusy(){
    if(document.querySelector('dialog[open]'))return true;
    var a=document.activeElement;if(a&&a.matches&&a.matches('input,textarea,select')&&(a.value||'')!=='')return true;
    try{if(typeof rec!=='undefined'&&rec)return true}catch(e){}
    return false;
  }
  function tryApply(){
    if(!pendingRemote.size)return;
    var D=window.__schoolDb&&window.__schoolDb(); // данные кабинета в памяти
    if(!D||typeof D!=='object'||cabinetBusy())return;
    pendingRemote.forEach(function(r,k){
      if(r.col==='_k'){if(r.deleted){}else if(!Array.isArray(D[r.id]))D[r.id]=[];}
      else if(r.col==='_v'){if(r.deleted)delete D[r.id];else D[r.id]=r.data}
      else{var a=D[r.col];if(!Array.isArray(a))a=D[r.col]=[];
        var i=a.findIndex(function(x){return String(x.id)===r.id});
        if(r.deleted){if(i>=0)a.splice(i,1)}
        else if(i>=0)a[i]=r.data;
        else{var s=r.seq||0,j=a.findIndex(function(x){var q=seqOf.get(r.col+'|'+x.id);return q!=null&&q>s});if(j<0)a.push(r.data);else a.splice(j,0,r.data)}}
      if(r.deleted)snap.delete(k);else snap.set(k,JSON.stringify(r.data));
    });
    pendingRemote.clear();
    var removed=dedupeLessons(D);
    if(removed)LS.setItem(KEY,JSON.stringify(D)); // отправит удаление дублей
    else origSet.call(LS,KEY,JSON.stringify(D));
    try{if(typeof render==='function')render()}catch(e){console.error('[sync] render',e)}
  }
  /* два телефона могли одновременно создать один и тот же урок (слот + дата) — оставляем один, одинаково на всех устройствах */
  function dedupeLessons(D){if(!Array.isArray(D.lessons))return 0;var g=new Map(),drop=new Set();
    D.lessons.forEach(function(l){if(!l.slotId)return;var k=l.slotId+'|'+(l.origDate||l.date);(g.get(k)||g.set(k,[]).get(k)).push(l)});
    g.forEach(function(ls){if(ls.length<2)return;
      var score=function(l){return (l.conductedAt||l.notConductedAt||l.videoUrl||l.topic||l.hw?1:0)};
      ls.sort(function(a,b){return score(b)-score(a)||(String(a.id)<String(b.id)?-1:1)});
      ls.slice(1).forEach(function(l){if(!score(l))drop.add(l)})});
    if(drop.size)D.lessons=D.lessons.filter(function(l){return !drop.has(l)});
    return drop.size}

  /* ---------- значок состояния связи ---------- */
  var el=null;
  function badge(){if(!document.body)return;
    if(!el){el=document.createElement('div');el.id='syncBadge';el.style.cssText='position:fixed;right:0;top:calc(55% - 30px);z-index:99999;font:11px system-ui;padding:2px 6px;border-radius:8px 0 0 8px;background:#0008;color:#fff;pointer-events:none';document.body.appendChild(el)}
    var off=!st.ok;el.style.maxWidth='90vw';el.textContent=off?'⚠ нет связи с сервером'+(st.err?': '+st.err.slice(0,90):''):(st.pending?'⟳ сохраняю':'● сервер');el.style.background=off?'#b91c1c':'#0007'}
  var css=document.createElement('style');css.textContent='#reset{display:none!important}';document.head.appendChild(css); // сброс демо-данных стёр бы данные у всех
  document.addEventListener('DOMContentLoaded',badge);

  setInterval(function(){
    if(initialFailed){ // при открытии не было связи: как только появится, перезагружаем страницу с общими данными
      if(!busy)enqueue(function(){return call('GET','?select=id&limit=1').then(function(){location.reload()},function(){})});return}
    if(busy)return tryApply();
    enqueue(function(){return flush().then(pull)});
  },POLL);
  document.addEventListener('visibilitychange',function(){if(!document.hidden&&!busy)enqueue(function(){return flush().then(pull)})});
  window.addEventListener('focusout',function(){setTimeout(tryApply,300)});
  window.SCHOOL_SYNC_STATE=st;
  window.SCHOOL_SYNC_POST=function(rows){return call('POST','?on_conflict=col,id',rows,{Prefer:'resolution=merge-duplicates,return=minimal'})};
  window.SCHOOL_DB=function(){return window.__schoolDb?window.__schoolDb():null}; // для проверки и отладки
})();
