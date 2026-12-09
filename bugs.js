/* Кнопка «🐞 Ошибка» для тестеров + автоматическая запись технических сбоев.
   Отчёты пишутся в ту же таблицу records: col='~bug' (от человека) и col='~err' (сбой скрипта).
   Список отчётов: bugs.html */
(function(){
  'use strict';
  var PAGES={'director.html':'Руководитель','teacher.html':'Учитель','student.html':'Ученик','care.html':'Отдел заботы'};
  var SESS={'teacher.html':'school_v1_teacher_session','student.html':'school_v1_student_session','care.html':'care_me'};
  var page=(location.pathname.split('/').pop()||'index.html');
  function who(){var id=page==='director.html'?'d1':(function(){try{return sessionStorage.getItem(SESS[page])}catch(e){return null}})();
    var D=window.__schoolDb&&window.__schoolDb(),u=D&&D.users&&D.users.find(function(x){return x.id===id});
    return {userId:id||null,userName:u?u.name:(id?id:'не вошёл')}}
  function screen(){var h=document.querySelector('#app h1, main h1, h1');return [location.hash,h&&h.textContent.trim().slice(0,60)].filter(Boolean).join(' · ')||'—'}
  function base(){var w=who();return {cabinet:PAGES[page]||page,userId:w.userId,userName:w.userName,screen:screen(),at:new Date().toISOString(),
    device:navigator.userAgent.slice(0,160),size:innerWidth+'×'+innerHeight}}
  function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,6)}
  function send(col,data){if(!window.SCHOOL_SYNC_POST)return Promise.reject(new Error('нет связи с сервером'));
    return window.SCHOOL_SYNC_POST([{col:col,id:uid(),data:data,deleted:false,seq:Date.now()}])}

  /* --- автоматические сбои --- */
  var sentErr=0,seenErr={};
  function logErr(msg,src){msg=String(msg||'').slice(0,300);if(!msg||seenErr[msg]||sentErr>=15)return;seenErr[msg]=1;sentErr++;
    var d=base();d.message=msg;d.source=String(src||'').slice(0,300);send('~err',d).catch(function(){})}
  window.addEventListener('error',function(e){logErr(e.message,(e.filename||'').split('/').pop()+':'+e.lineno+':'+e.colno+(e.error&&e.error.stack?'\n'+e.error.stack.slice(0,250):''))});
  window.addEventListener('unhandledrejection',function(e){var r=e.reason;logErr('Promise: '+(r&&r.message||r),r&&r.stack)});
  var ce=console.error;console.error=function(){try{var a=[].slice.call(arguments).map(function(x){return x&&x.message||String(x)}).join(' ');if(!/^\[sync\]/.test(a))logErr('console: '+a)}catch(_){}return ce.apply(console,arguments)};

  /* --- кнопка и окно --- */
  function ui(){
    var css=document.createElement('style');css.textContent=
      '#bugBtn{position:fixed;right:0;top:55%;z-index:99998;font:13px system-ui;padding:8px 6px 8px 8px;border-radius:12px 0 0 12px;border-right:0!important;writing-mode:vertical-rl;border:1px solid #9998;background:#fff;color:#111;box-shadow:0 1px 4px #0003}'+
      '#bugBox{position:fixed;inset:0;z-index:99999;background:#0007;display:flex;align-items:flex-end;justify-content:center}'+
      '#bugBox>div{background:#fff;color:#111;width:100%;max-width:480px;padding:16px;border-radius:14px 14px 0 0;font:16px/1.4 system-ui}'+
      '#bugBox textarea{width:100%;min-height:110px;font:16px system-ui;padding:8px;box-sizing:border-box;margin:8px 0}'+
      '#bugBox button{font:16px system-ui;padding:10px 14px;margin-right:8px;border-radius:8px;border:1px solid #999;background:#f4f4f4}'+
      '#bugBox button.go{background:#2563eb;color:#fff;border-color:#2563eb}#bugBox .m{color:#666;font-size:13px}';
    document.head.appendChild(css);
    var b=document.createElement('button');b.id='bugBtn';b.type='button';b.textContent='🐞 Ошибка';document.body.appendChild(b);
    b.onclick=function(){
      var box=document.createElement('div');box.id='bugBox';
      box.innerHTML='<div><b>Сообщить об ошибке</b><div class="m">Что вы делали и что пошло не так? Что ожидали увидеть?</div>'+
        '<textarea id="bugText" placeholder="Например: нажал «Отправить» в чате с учителем, сообщение не появилось"></textarea>'+
        '<div class="m" id="bugInfo"></div><p><button class="go" id="bugSend" type="button">Отправить</button><button id="bugCancel" type="button">Отмена</button></p></div>';
      document.body.appendChild(box);var w=who();
      box.querySelector('#bugInfo').textContent='Будет приложено: '+(PAGES[page]||page)+', '+w.userName+', экран '+screen()+', время.';
      var t=box.querySelector('#bugText');setTimeout(function(){t.focus()},50);
      var close=function(){box.remove()};
      box.querySelector('#bugCancel').onclick=close;box.onclick=function(e){if(e.target===box)close()};
      box.querySelector('#bugSend').onclick=function(){var txt=t.value.trim();if(!txt){t.focus();return}
        var btn=this;btn.disabled=true;btn.textContent='Отправляю…';var d=base();d.text=txt.slice(0,2000);
        send('~bug',d).then(function(){box.firstChild.innerHTML='<b>Спасибо!</b><p>Отчёт отправлен.</p><p><button class="go" type="button">Закрыть</button></p>';box.querySelector('button').onclick=close},
          function(e){btn.disabled=false;btn.textContent='Отправить';box.querySelector('#bugInfo').textContent='Не удалось отправить: '+(e.message||e)+'. Попробуйте ещё раз.'})};
    };
  }
  if(document.body)ui();else document.addEventListener('DOMContentLoaded',ui);
})();
