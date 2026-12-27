'use strict';
const $=s=>document.querySelector(s),esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),nf=n=>Number(n||0).toLocaleString('en-IN');
const {norm}=E,LS=(k,v)=>{try{if(v===undefined)return localStorage.getItem('stocktake.'+k);localStorage.setItem('stocktake.'+k,v)}catch(e){return null}};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const DEV=LS('dev')||(()=>{const d=uid();LS('dev',d);return d})();
const when=t=>new Date(t).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});

/* ---------- storage: everything stays on this phone ---------- */
let db;
const openDb=()=>new Promise((ok,no)=>{const r=indexedDB.open('stock-take',1);
  r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('counts',{keyPath:'id'});d.createObjectStore('lists',{keyPath:'cid'});d.createObjectStore('scans',{keyPath:'id'}).createIndex('cid','cid')};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=(st,mode,fn)=>new Promise((ok,no)=>{const t=db.transaction(st,mode),r=fn(t.objectStore(st));t.oncomplete=()=>ok(r&&r.result);t.onerror=t.onabort=()=>no(t.error||Error('Could not save'))});
const put=(st,v)=>tx(st,'readwrite',s=>{[].concat(v).forEach(x=>s.put(x))}),get=(st,k)=>tx(st,'readonly',s=>s.get(k)),all=st=>tx(st,'readonly',s=>s.getAll());
const del=(st,k)=>tx(st,'readwrite',s=>{[].concat(k).forEach(x=>s.delete(x))});
const scansOf=cid=>tx('scans','readonly',s=>s.index('cid').getAll(cid));

/* ---------- state ---------- */
let C=null,scans=[],T=new Map(),L=new Map(),tab='scan',filter='short',q='',last=null,gate=null;
const own=()=>C.mode==='own';
const retally=()=>{T=E.tally(scans,own())};
const pcs=()=>{let n=0;for(const e of T.values())n+=e.n;return n};
const label=code=>{const i=L.get(norm(code));return i?{n:i.n||i.c,s:[i.n?i.c:'',i.s&&'Size '+i.s,i.p?'₹'+nf(i.p):''].filter(Boolean).join(' · '),i}:{n:code,s:L.size?'Not in stock list':'',i:null}};
async function load(id){C=await get('counts',id);if(!C)return false;
  scans=await scansOf(id);scans.sort((a,b)=>a.t-b.t);const l=await get('lists',id);L=E.index(l?l.items:[]);retally();last=null;q='';filter='short';newGate();return true}
function newGate(){gate=new E.Gate({gap:C.gap||1200,known:k=>L.size?L.has(k):null})}

/* ---------- small helpers ---------- */
let tt;function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,3500)}
const dlg=$('#dlg');
function sheet(html,on){dlg.innerHTML=html;dlg.onclick=e=>{if(e.target===dlg||e.target.closest('[data-x]'))return dlg.close();on&&on(e)};if(!dlg.open)dlg.showModal();return dlg}
const ask=(title,body,yes,danger)=>new Promise(ok=>{let r=false;sheet(`<div class="b"><h2>${esc(title)}</h2><p>${esc(body)}</p><div class="row"><button data-x>Cancel</button><button class="${danger?'danger':'main'}" data-y>${esc(yes)}</button></div></div>`,e=>{if(e.target.closest('[data-y]')){r=true;dlg.close()}});dlg.addEventListener('close',()=>ok(r),{once:true})});
const lib=()=>window.XLSX?Promise.resolve():(lib.p=lib.p||new Promise((ok,no)=>{const s=document.createElement('script');s.src='xlsx.js';s.onload=ok;s.onerror=()=>{lib.p=null;no(Error('The Excel part of the app could not load. Connect to the internet once and try again.'))};document.head.append(s)}));
async function give(blob,name){
  const f=new File([blob],name,{type:blob.type});
  if(matchMedia('(pointer:coarse)').matches&&navigator.canShare&&navigator.canShare({files:[f]})){
    try{await navigator.share({files:[f],title:name});return}catch(e){if(e.name==='AbortError')return}}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);toast('Saved in Downloads: '+name);
}
const safe=s=>s.replace(/[^\p{L}\p{N} _-]+/gu,'').trim()||'Stock count';
const pickFile=accept=>new Promise(ok=>{const i=document.createElement('input');i.type='file';if(accept)i.accept=accept;i.style.display='none';document.body.append(i);i.onchange=()=>{ok(i.files[0]||null);i.remove()};i.oncancel=()=>{ok(null);i.remove()};i.click()});

/* ---------- sound and vibration ---------- */
let ac;const sound=()=>LS('mute')!=='1';
function beep(kind){
  if(navigator.vibrate)try{navigator.vibrate(kind==='ok'?60:[120,60,120])}catch(e){}
  if(!sound()||!ac)return;if(ac.state!=='running')ac.resume();
  (kind==='ok'?[[1750,0,.09]]:kind==='warn'?[[620,0,.13],[620,.2,.13]]:[[220,0,.4]]).forEach(([f,d,l])=>{const o=ac.createOscillator(),g=ac.createGain(),t=ac.currentTime+d;o.type='square';o.frequency.value=f;g.gain.setValueAtTime(.25,t);g.gain.exponentialRampToValueAtTime(.001,t+l);o.connect(g).connect(ac.destination);o.start(t);o.stop(t+l)});
}

/* ---------- camera ---------- */
const cam={on:false,stream:null,run:0,worker:null,native:null,wait:new Map(),n:0,zoom:1,torch:false};
async function setupReader(){
  if(cam.native===null&&!cam.ready){cam.ready=true;
    try{if('BarcodeDetector' in window){const f=await BarcodeDetector.getSupportedFormats();if(f.includes('code_128')&&f.includes('ean_13')){cam.fmts=f}}}catch(e){}}
  cam.native=cam.fmts&&!cam.nativeBad?new BarcodeDetector({formats:cam.fmts.filter(x=>(C.qr?/^(code_|codabar|ean|itf|upc|qr|data_matrix)/:/^(code_|codabar|ean|itf|upc)/).test(x))}):null;
  if(!cam.native)startWorker();
}
function startWorker(){if(cam.worker)return;cam.worker=new Worker('scan-worker.js');
  cam.worker.onmessage=e=>{const f=cam.wait.get(e.data.id);cam.wait.delete(e.data.id);if(e.data.err)cam.err=e.data.err;f&&f(e.data.codes)};
  cam.worker.onerror=()=>{cam.err='reader';for(const f of cam.wait.values())f([]);cam.wait.clear()}}
async function read(cv,cx){
  if(cam.native)try{const r=await cam.native.detect(cv);return r.map(x=>({code:x.rawValue,fmt:x.format,x:(x.boundingBox.x+x.boundingBox.width/2)/cv.width,y:(x.boundingBox.y+x.boundingBox.height/2)/cv.height})).filter(x=>x.code)}
    catch(e){cam.nativeBad=true;cam.native=null;startWorker()}
  const img=cx.getImageData(0,0,cv.width,cv.height),id=++cam.n;
  return new Promise(ok=>{cam.wait.set(id,ok);cam.worker.postMessage({id,img,qr:!!C.qr},[img.data.buffer])});
}
async function startCam(){
  try{ac=ac||new (window.AudioContext||webkitAudioContext)();ac.resume()}catch(e){}
  const st=$('#start');if(st)st.innerHTML='<p>Opening camera…</p>';
  try{
    if(!navigator.mediaDevices)throw Object.assign(Error(),{name:'NoCam'});
    stopCam();const run=++cam.run;
    const size={width:{ideal:1920},height:{ideal:1080}},id=LS('cam');let s;
    try{s=await navigator.mediaDevices.getUserMedia({audio:false,video:id?{...size,deviceId:{exact:id}}:{...size,facingMode:{ideal:'environment'}}})}
    catch(e){if(!id)throw e;LS('cam','');s=await navigator.mediaDevices.getUserMedia({audio:false,video:{...size,facingMode:{ideal:'environment'}}})}
    if(run!==cam.run||tab!=='scan'||!C){s.getTracks().forEach(t=>t.stop());return}
    cam.stream=s;cam.track=s.getVideoTracks()[0];cam.caps=cam.track.getCapabilities?cam.track.getCapabilities():{};cam.torch=false;cam.zoom=1;
    if((cam.caps.focusMode||[]).includes('continuous'))cam.track.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{});
    cam.track.onended=()=>{if(run===cam.run){stopCam();drawStart()}};
    const v=$('#cam video');v.srcObject=s;await v.play();
    cam.backs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'&&!/front|user|selfie/i.test(d.label));
    await setupReader();cam.on=true;gate.reset();lock();drawStart();loop(run,v);
  }catch(e){stopCam();const m={NotAllowedError:'Camera is blocked. Allow the camera for this app in your phone settings, then try again.',NotFoundError:'No camera was found on this device.',NotReadableError:'Another app is using the camera. Close it and try again.',NoCam:'This browser cannot open the camera. Use Chrome on Android or Safari on iPhone.'}[e.name]||'The camera did not open. Please try again.';drawStart(m)}
}
function stopCam(){cam.run++;cam.on=false;if(cam.stream)cam.stream.getTracks().forEach(t=>{t.onended=null;t.stop()});cam.stream=null;if(cam.wl){cam.wl.release().catch(()=>{});cam.wl=null}}
async function lock(){try{cam.wl=await navigator.wakeLock.request('screen')}catch(e){}}
async function loop(run,v){
  const cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});let blank=0;
  while(run===cam.run){
    const t0=performance.now();
    if(v.videoWidth&&!dlg.open){
      const box=$('#cam').getBoundingClientRect(),b=$('#band').getBoundingClientRect(),k=Math.max(box.width/v.videoWidth,box.height/v.videoHeight);
      const ox=(v.videoWidth*k-box.width)/2,oy=(v.videoHeight*k-box.height)/2;
      const sx=(b.left-box.left+ox)/k,sy=(b.top-box.top+oy)/k,sw=b.width/k,sh=b.height/k,r=Math.min(1,1280/sw);
      cv.width=Math.round(sw*r);cv.height=Math.round(sh*r);cx.drawImage(v,sx,sy,sw,sh,0,0,cv.width,cv.height);
      const codes=await read(cv,cx);if(run!==cam.run)return;
      if(cam.err&&!codes.length&&++blank===20){stopCam();drawStart('The barcode reader could not load. Connect to the internet once, close the app and open it again.');cam.err=null;if(cam.worker)cam.worker.terminate();cam.worker=null;return}
      if(!dlg.open){const hit=gate.feed(codes,performance.now());if(hit)await add(hit)}
    }
    await new Promise(r=>setTimeout(r,Math.max(8,55-(performance.now()-t0))));
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(cam.on){stopCam();cam.back=true}}else if(cam.back){cam.back=false;if(C&&tab==='scan')startCam()}});

/* ---------- counting ---------- */
let busy=Promise.resolve();
function add(code,qty=1,o={}){return busy=busy.then(()=>doAdd(String(code).trim(),qty,o)).catch(e=>{beep('bad');show({kind:'bad',title:'NOT SAVED: '+code,sub:'This phone could not save. Free some space and scan again.',n:'!'})})}
async function doAdd(code,qty,o){
  if(!code||C.closed)return;
  const k=norm(code),l=label(code),e=T.get(k);
  if(own()&&qty>0&&e&&e.n>0){const p=scans.filter(s=>norm(s.c)===k&&s.q>0).pop();beep('bad');return show({kind:'bad',title:l.n,sub:'Already counted in '+(p?p.sec+', '+when(p.t):'this count')+'. Not added again.',n:'✕'})}
  if(L.size&&!l.i&&C.only&&!o.force){beep('warn');return show({kind:'warn',title:code,sub:'Not in stock list. Not counted.',n:'✕'})}
  const s={id:uid(),cid:C.id,c:code,sec:C.sec,t:Date.now(),q:qty,who:C.who||'',dev:DEV};
  await put('scans',s);scans.push(s);
  const sec=C.sec;if(own())retally();else{const x=T.get(k)||{code,n:0,secs:{},t:0};x.n+=qty;x.secs[sec]=(x.secs[sec]||0)+qty;x.t=s.t;T.set(k,x)}
  last=s;const kind=L.size&&!l.i?'warn':'ok';beep(kind);
  const c=T.get(k),n=c?c.n:0;
  show({kind,title:l.n,sub:[l.s,l.i?'System stock '+nf(l.i.q):''].filter(Boolean).join(' · '),n});
}
let ft;function show(r){const p=$('#last');if(!p)return;
  p.className=r.kind;p.innerHTML=`<div><h2>${esc(r.title)}</h2><p>${esc(r.sub)}</p></div><div class="num">${typeof r.n==='number'?nf(r.n):esc(r.n)}</div>`;
  const b=$('#band');if(b){b.className=r.kind;clearTimeout(ft);ft=setTimeout(()=>b.className='',350)}drawRecent()}
async function undo(){
  await busy;const s=last&&scans.includes(last)?last:scans.filter(x=>x.dev===DEV).pop();
  if(!s)return toast('Nothing to undo');
  await del('scans',s.id);scans.splice(scans.indexOf(s),1);retally();last=scans.filter(x=>x.dev===DEV).pop()||null;gate.hold(s.c,performance.now());
  show({kind:'',title:'Removed: '+label(s.c).n,sub:(s.q>1?s.q+' pieces, ':'')+s.sec,n:'−'+Math.abs(s.q)});
}

/* ---------- screens ---------- */
const app=$('#app');
function shell(title,body,o={}){app.innerHTML=`<header>${o.back?'<button data-a="home" aria-label="All counts">‹</button>':''}<h1>${esc(title)}</h1>${o.right||''}</header><main class="${o.cls||''}">${body}</main>${o.nav||''}`}
const nav=()=>`<nav>${[['scan','Scan'],['items','Items'],['report','Report'],['more','More']].map(([k,n])=>`<button data-tab="${k}"${tab===k?' aria-current="page"':''}>${n}</button>`).join('')}</nav>`;
let installEv=null;addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEv=e;if(!C)home()});
const standalone=()=>matchMedia('(display-mode:standalone)').matches||navigator.standalone;
async function home(){
  stopCam();C=null;const cs=(await all('counts')).sort((a,b)=>b.t-a.t),sums=await Promise.all(cs.map(async c=>{const t=E.tally(await scansOf(c.id),c.mode==='own');let n=0;for(const e of t.values())n+=e.n;return n}));
  if(C)return;
  const ios=/iPhone|iPad/.test(navigator.userAgent);
  shell('Stock Take',`${standalone()||!(installEv||ios)?'':`<div class="card"><p><b>Install this app first</b><br>${ios?'In Safari tap Share, then <b>Add to Home Screen</b>. Then count from that icon, because counts made here stay in Safari.':'It opens full screen and works without internet.'}</p>${ios?'':'<button data-a="install">Install on this phone</button>'}</div>`}
  <button class="main" data-a="new" style="min-height:60px;font-size:18px;flex:none">New stock count</button>
  ${cs.map((c,i)=>`<button class="open" data-open="${esc(c.id)}"><h3>${esc(c.name)}</h3><span class="num">${nf(sums[i])}</span><small>${c.closed?'Finished':'Open'}, started ${when(c.t)}</small><small>pcs</small></button>`).join('')||'<p class="mute" style="text-align:center">No counts yet. Start one, point the camera at a barcode, and keep moving to the next piece.</p>'}`);
}
function newCount(){
  const d=new Date().toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
  sheet(`<form><h2>New stock count</h2>
  <label class="f">Count name<input name="name" required maxlength="60" value="Stock count ${d}"></label>
  <label class="f">Your name<input name="who" maxlength="40" value="${esc(LS('who')||'')}" autocomplete="name"></label>
  <label class="f">Section you are counting<input name="sec" required maxlength="40" placeholder="Ground floor, Rack 4"></label>
  <div><b>How are pieces barcoded?</b>
  <label class="pick"><input type="radio" name="mode" value="many" checked><span>Same barcode on many pieces<small>Every scan adds one piece.</small></span></label>
  <label class="pick"><input type="radio" name="mode" value="own"><span>Every piece has its own barcode<small>A barcode counts only once. Repeats give a warning.</small></span></label></div>
  <div class="row"><button type="button" data-x>Cancel</button><button class="main">Start count</button></div></form>`);
  dlg.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),v=k=>String(f.get(k)||'').trim();LS('who',v('who'));
    const c={id:uid(),name:v('name')||'Stock count',who:v('who'),sec:v('sec')||'Main',secs:[v('sec')||'Main'],mode:v('mode'),t:Date.now(),gap:1200};
    await put('counts',c);dlg.close();if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});location.hash='#'+c.id};
}
function draw(){
  if(tab!=='scan')stopCam();
  ({scan:drawScan,items:drawItems,report:drawReport,more:drawMore})[tab]();
}
function drawScan(){
  const sec=`<button data-a="sec">${esc(C.sec)} ▾</button>`;
  if(C.closed)return shell(C.name,`<div class="card"><h2>This count is finished</h2><p>${nf(pcs())} pieces counted. Reopen it from More to scan again.</p></div>`,{back:1,nav:nav()});
  shell(C.name,`<div id="cam"><video playsinline muted></video><div id="band"></div><div id="ctl"></div><div id="start"></div></div>
  <div id="last" aria-live="polite"><div><h2>Ready</h2><p>${L.size?nf(L.size)+' barcodes in stock list':'No stock list loaded. You can add it from More at any time.'}</p></div></div>
  <div id="acts"><button data-a="undo">Undo</button><button data-a="plus">+ Qty</button><button data-a="type">Type code</button></div>
  <div id="tot"></div><ul id="recent"></ul>`,{back:1,cls:'scan',right:sec,nav:nav()});
  drawStart();drawRecent();
}
function drawStart(err){
  const s=$('#start');if(!s)return;s.hidden=cam.on;
  s.innerHTML=`${err?`<p role="alert">${esc(err)}</p>`:''}<button data-a="cam">${err?'Try again':scans.length?'Continue scanning':'Start scanning'}</button><p>Keep one barcode inside the box. It beeps, then move to the next.</p>`;
  const c=cam.caps||{},z=c.zoom&&c.zoom.max>=2;
  $('#ctl').innerHTML=cam.on?`${cam.backs&&cam.backs.length>1?'<button data-a="swap">Change camera</button>':''}${z?`<button data-a="zoom">Zoom ${cam.zoom}×</button>`:''}${c.torch?`<button data-a="torch">Light ${cam.torch?'off':'on'}</button>`:''}<button data-a="pause">Pause</button>`:'';
}
function drawRecent(){
  const u=$('#recent');if(!u)return;let sn=0;for(const e of T.values())sn+=e.secs[C.sec]||0;
  $('#tot').innerHTML=`<span>${esc(C.sec)}: ${nf(sn)}</span><span>Total: ${nf(pcs())}</span>`;
  u.innerHTML=scans.slice(-25).reverse().map(s=>{const l=label(s.c);return `<li class="li"><b>${esc(l.n)}</b><small>${esc([l.s,s.sec].filter(Boolean).join(' · '))}</small><span class="num">${s.q>0?'+':'−'}${nf(Math.abs(s.q))}</span></li>`}).join('');
}
function drawItems(){
  shell(C.name,`<input type="search" id="q" placeholder="Search barcode or item" aria-label="Search barcode or item" value="${esc(q)}" style="flex:none"><div id="hits"></div>`,{back:1,nav:nav()});
  const go=()=>{const w=q.toLowerCase().split(/\s+/).filter(Boolean),out=[];let more=0;
    const src=q&&L.size?new Map([...T,...[...L].filter(([k])=>!T.has(k)).map(([k,i])=>[k,{code:i.c,n:0,secs:{},t:0}])]):T;
    for(const e of [...src.values()].sort((a,b)=>b.t-a.t)){const l=label(e.code);if(w.length&&!w.every(x=>(e.code+' '+l.n+' '+l.s).toLowerCase().includes(x)))continue;if(out.length<150)out.push([e,l]);else more++}
    $('#hits').innerHTML=out.length?`<div class="tbl">${out.map(([e,l])=>`<button class="li" data-item="${esc(e.code)}"><b>${esc(l.n)}</b><small>${esc([l.s,Object.keys(e.secs).join(', ')].filter(Boolean).join(' · '))}</small><span class="num">${nf(e.n)}</span></button>`).join('')}</div>${more?`<p class="mute">${nf(more)} more. Search to narrow the list.</p>`:''}`:`<p class="mute">${q?'Nothing matches.':'Nothing scanned yet.'}</p>`};
  $('#q').oninput=e=>{q=e.target.value;go()};go();
}
function itemSheet(code){
  const k=norm(code),l=label(code),e=T.get(k)||{n:0,secs:{}},secs=[...new Set([...Object.keys(e.secs),C.sec])];
  sheet(`<form><h2>${esc(l.n)}</h2><p class="mute">${esc([l.i&&l.i.n?'':code,l.s,l.i?'System stock '+nf(l.i.q):''].filter(Boolean).join(' · '))}</p>
  ${C.closed?`<p>Counted: <b>${nf(e.n)}</b></p><button type="button" data-x>Close</button>`:own()?`<p>${e.n?'Counted in '+esc(Object.keys(e.secs)[0]):'Not counted yet'}</p><div class="row"><button type="button" data-x>Close</button>${e.n?'<button class="danger">Remove this piece</button>':'<button class="main">Mark as counted</button>'}</div>`
  :`${secs.map((s,i)=>`<label class="f">Pieces in ${esc(s)}<input type="number" inputmode="numeric" min="0" step="1" name="s${i}" value="${e.secs[s]||0}"></label>`).join('')}<div class="row"><button type="button" data-x>Cancel</button><button class="main">Save</button></div>`}</form>`);
  dlg.querySelector('form').onsubmit=async ev=>{ev.preventDefault();const f=new FormData(ev.target),out=[],mk=(sec,qty)=>out.push({id:uid(),cid:C.id,c:code,sec,t:Date.now(),q:qty,who:C.who||'',dev:DEV});
    if(own()){if(e.n)scans.filter(s=>norm(s.c)===k).reduce((m,s)=>m.set(s.sec,(m.get(s.sec)||0)+s.q),new Map()).forEach((n,s)=>n&&mk(s,-n));else mk(C.sec,1)}
    else secs.forEach((s,i)=>{const n=Math.max(0,Math.round(+f.get('s'+i)||0)),d=n-(e.secs[s]||0);if(d)mk(s,d)});
    if(out.length){await put('scans',out);scans.push(...out);retally()}dlg.close();draw()};
}
function drawReport(){
  lib().catch(()=>{});
  const n=pcs(),secT={};for(const e of T.values())for(const s in e.secs)secT[s]=(secT[s]||0)+e.secs[s];
  const secHtml=`<h2>By section</h2><div class="tbl">${Object.keys(secT).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(s=>`<div class="li"><b>${esc(s)}</b><span class="num">${nf(secT[s])}</span></div>`).join('')||'<p class="mute">Nothing scanned yet.</p>'}</div>`;
  const btn='<button class="main" data-a="excel" style="flex:none">Send Excel report</button>';
  if(!L.size)return shell(C.name,`<div class="grid" style="grid-template-columns:1fr 1fr"><div><span class="num">${nf(n)}</span>Pieces counted</div><div><span class="num">${nf(T.size)}</span>Different barcodes</div></div><div class="card"><p>Load your stock list to see what is short or extra.</p><button data-a="list">Load stock list</button></div>${btn}${secHtml}`,{back:1,nav:nav()});
  const r=E.report(L,T),s=r.sum;
  const box=(k,v,t)=>`<button data-f="${k}" aria-pressed="${filter===k}"><span class="num">${nf(v)}</span>${t}</button>`;
  const rows=r.rows.filter(x=>x.st===filter).sort((a,b)=>Math.abs(b.d)-Math.abs(a.d));
  shell(C.name,`<div class="grid"><div><span class="num">${nf(s.sys)}</span>System pcs</div><div><span class="num">${nf(s.cnt)}</span>Counted pcs</div><div><span class="num ${s.cnt<s.sys?'neg':''}">${s.cnt<s.sys?'−':''}${nf(Math.abs(s.cnt-s.sys))}</span>Difference</div>
  ${box('short',s.short,'Short')}${box('extra',s.extra,'Extra')}${box('none',s.none,'Not scanned')}${box('unknown',s.unknown,'Not in list')}${box('match',s.match,'Matched')}<div>${s.value?`<span class="num" style="font-size:19px">${s.value<0?'−':'+'}₹${nf(Math.abs(Math.round(s.value)))}</span>Difference at MRP`:''}</div></div>
  <p class="mute" style="margin:0">The boxes with words count barcodes. Tap one to see its items.</p>${btn}
  <h2>${E.ST[filter]}</h2>${rows.length?`<div class="tbl">${rows.slice(0,200).map(x=>`<button class="li" data-item="${esc(x.code)}"><b>${esc(x.n||x.code)}</b><small>${esc([x.n?x.code:'',x.s&&'Size '+x.s,'system '+nf(x.sys)+', counted '+nf(x.cnt)].filter(Boolean).join(' · '))}</small><span class="num ${x.d<0?'neg':x.d>0?'pos':''}">${x.d>0?'+':x.d<0?'−':''}${nf(Math.abs(x.d))}</span></button>`).join('')}</div>${rows.length>200?`<p class="mute">First 200 of ${nf(rows.length)}. The Excel report has all of them.</p>`:''}`:'<p class="mute" style="margin:0">None.</p>'}${secHtml}`,{back:1,nav:nav()});
}
async function excel(){
  await lib();const X=XLSX,wb=X.utils.book_new(),r=E.report(L,T),s=r.sum,has=L.size>0;
  const sh=(name,rows,w)=>{const ws=X.utils.aoa_to_sheet(rows);ws['!cols']=w.map(x=>({wch:x}));if(name!=='Summary')ws['!autofilter']={ref:ws['!ref']};X.utils.book_append_sheet(wb,ws,name)};
  const secs={};for(const e of T.values())for(const k in e.secs)secs[k]=(secs[k]||0)+e.secs[k];
  sh('Summary',[['Stock count',C.name],['Started',when(C.t)],['Report made',when(Date.now())],['Pieces counted',pcs()],...(has?[['System pieces',s.sys],['Difference in pieces',s.cnt-s.sys],['Difference at MRP',Math.round(s.value)],['Barcodes matched',s.match],['Barcodes short',s.short],['Barcodes extra',s.extra],['Barcodes not scanned',s.none],['Barcodes not in list',s.unknown]]:[]),[],['Section','Pieces'],...Object.entries(secs)],[26,30]);
  const ln=x=>[x.code,x.n,x.s,x.p||'',x.sys,x.cnt,x.d,E.ST[x.st],Object.entries(x.secs).map(([k,n])=>k+': '+n).join(', ')],H=['Barcode','Item','Size','MRP','System qty','Counted qty','Difference','Result','Where counted'],W=[18,36,8,10,11,12,11,13,40];
  if(has){sh('Differences',[H,...r.rows.filter(x=>x.d).sort((a,b)=>a.d-b.d).map(ln)],W);sh('All items',[H,...r.rows.map(ln)],W)}
  else sh('Counted',[['Barcode','Counted qty','Where counted'],...r.rows.map(x=>[x.code,x.cnt,ln(x)[8]])],[18,12,40]);
  sh('Scan log',[['Time','Barcode','Item','Qty','Section','Person'],...scans.map(x=>[new Date(x.t).toLocaleString('en-IN'),x.c,label(x.c).i?label(x.c).n:'',x.q,x.sec,x.who])],[22,18,36,6,20,16]);
  await give(new Blob([X.write(wb,{type:'array',bookType:'xlsx',compression:true})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),safe(C.name)+'.xlsx');
}
function drawMore(){
  const mine=scans.filter(s=>s.dev===DEV).length,others=new Map();scans.filter(s=>s.dev!==DEV).forEach(s=>others.set(s.dev,[s.who||'Another phone',(others.get(s.dev)||[0,0])[1]+s.q]));
  shell(C.name,`<div class="card"><h2>Stock list</h2><p>${L.size?`<b>${nf(L.size)}</b> barcodes, from ${esc(C.file||'file')}`:'Load an Excel or CSV file from WizApp with barcode and stock quantity. The report then shows short and extra pieces.'}</p><button data-a="list">${L.size?'Replace stock list':'Load stock list'}</button>
  ${L.size?`<label class="pick"><input type="checkbox" data-set="only"${C.only?' checked':''}><span>Count only barcodes in the list<small>Others give a warning and are not added.</small></span></label>`:''}</div>
  <div class="card"><h2>More than one phone</h2><p>Each person counts on their own phone and sends their count to one main phone. Loading a newer file from the same phone replaces the older one.</p>${[...others.values()].map(([w,n])=>`<p><b>${esc(w)}</b>: ${nf(n)} pcs added</p>`).join('')}<div class="row"><button data-a="send"${mine?'':' disabled'}>Send my count</button><button data-a="merge"${C.closed?' disabled':''}>Add a phone's count</button></div></div>
  <div class="card"><h2>Scanning</h2><label class="f">Count the same barcode again after<select data-set="gap"><option value="800">1 second away from the camera (fast)</option><option value="1200">1.5 seconds away (normal)</option><option value="2500">3 seconds away (careful)</option></select></label>
  <label class="pick"><input type="checkbox" data-set="sound"${sound()?' checked':''}><span>Beep on each scan</span></label>
  <label class="pick"><input type="checkbox" data-set="qr"${C.qr?' checked':''}><span>Read QR codes too<small>Leave off if brand tags have QR codes.</small></span></label></div>
  <div class="card"><h2>This count</h2><button data-a="close">${C.closed?'Reopen count':'Finish count'}</button><button class="danger" data-a="clearsec"${C.closed?' disabled':''}>Count ${esc(C.sec)} again</button><button class="danger" data-a="delete">Delete this count</button></div>
  <p class="mute">Counts are kept only on this phone. Send the Excel report before clearing browser data or changing phones.</p>`,{back:1,nav:nav()});
  const g=$('[data-set=gap]');g.value=String(C.gap||1200);
}
async function loadList(){
  const f=await pickFile('.xlsx,.xls,.csv,.txt,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv');if(!f)return;
  toast('Reading '+f.name+'…');let rows;
  try{await lib();const buf=await f.arrayBuffer();
    if(/\.(csv|txt)$/i.test(f.name)){const t=new TextDecoder().decode(buf);rows=t.split('\n')[0].includes('\t')?t.split(/\r?\n/).map(l=>l.split('\t')):E.parseCsv(t)}
    else{const wb=XLSX.read(buf,{type:'array'});rows=wb.SheetNames.map(n=>XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:null})).sort((a,b)=>b.length-a.length)[0]}
    if(!rows||rows.length<2)throw Error('This file has no rows.')}
  catch(e){return sheet(`<div class="b"><h2>Could not read this file</h2><p>${esc(e.message)}</p><button data-x>Close</button></div>`)}
  $('#toast').hidden=true;
  const g=E.guess(rows),head=rows[g.head]||[],width=Math.max(...rows.slice(0,50).map(r=>r?r.length:0));
  const ex=j=>{for(const r of rows.slice(g.head+1,g.head+40))if(r&&r[j]!=null&&r[j]!=='')return String(r[j]).slice(0,22);return ''};
  const opts=(k,none)=>`${none?`<option value="">${none}</option>`:''}${Array.from({length:width},(_,j)=>`<option value="${j}"${g.map[k]===j?' selected':''}>${esc((head[j]==null||head[j]===''?'Column '+(j+1):head[j])+(ex(j)?' (e.g. '+ex(j)+')':''))}</option>`).join('')}`;
  sheet(`<form><h2>Check the columns</h2><label class="f">Barcode<select name="c" required>${opts('c','Choose')}</select></label><label class="f">Stock quantity<select name="q">${opts('q','None, each row is 1 piece')}</select></label>
  <label class="f">Item name<select name="n">${opts('n','None')}</select></label><label class="f">Colour<select name="x">${opts('x','None')}</select></label><label class="f">Size<select name="s">${opts('s','None')}</select></label><label class="f">MRP<select name="p">${opts('p','None')}</select></label>
  <p id="pv" class="mute"></p><div class="row"><button type="button" data-x>Cancel</button><button class="main">Use this list</button></div></form>`);
  const form=dlg.querySelector('form'),read=()=>{const m={};for(const [k,v] of new FormData(form))if(v!=='')m[k]=+v;return m.c==null?null:E.readList(rows,g.head,m)};
  const pv=()=>{const r=read();$('#pv').textContent=r?`${nf(r.items.length)} rows, ${nf(r.items.reduce((a,i)=>a+i.q,0))} pieces in stock${r.skipped?`. ${nf(r.skipped)} rows without a barcode left out`:''}`:''};
  form.onchange=pv;pv();
  form.onsubmit=async e=>{e.preventDefault();const r=read();if(!r||!r.items.length)return toast('No barcodes found in that column');
    await put('lists',{cid:C.id,items:r.items});C.file=f.name;await put('counts',C);L=E.index(r.items);newGate();dlg.close();toast('Stock list loaded');draw()};
}
function sections(){
  sheet(`<form><h2>Which section?</h2><div class="list">${C.secs.map((s,i)=>`<button type="button" class="${s===C.sec?'main':''}" data-s="${i}">${esc(s)}</button>`).join('')}</div><label class="f">New section<input name="n" maxlength="40" placeholder="First floor, Rack 2"></label><div class="row"><button type="button" data-x>Cancel</button><button class="main">Add section</button></div></form>`,e=>{const b=e.target.closest('[data-s]');if(b)set(C.secs[+b.dataset.s])});
  const set=async s=>{await busy;C.sec=s;if(!C.secs.includes(s))C.secs.push(s);await put('counts',C);dlg.close();gate.reset();$('header [data-a=sec]').textContent=s+' ▾';drawRecent()};
  dlg.querySelector('form').onsubmit=e=>{e.preventDefault();const n=String(new FormData(e.target).get('n')).trim();if(n)set(C.secs.find(x=>x.toLowerCase()===n.toLowerCase())||n)};
}
const acts={
  home(){location.hash=''},new:newCount,sec:sections,cam:startCam,undo,
  async install(){if(!installEv)return;installEv.prompt();await installEv.userChoice;installEv=null;home()},
  pause(){stopCam();drawStart()},
  async torch(){try{await cam.track.applyConstraints({advanced:[{torch:!cam.torch}]});cam.torch=!cam.torch}catch(e){toast('The light did not switch')}drawStart()},
  async zoom(){const n=cam.zoom>=3||cam.zoom+1>cam.caps.zoom.max?1:cam.zoom+1;try{await cam.track.applyConstraints({advanced:[{zoom:Math.max(n,cam.caps.zoom.min)}]});cam.zoom=n}catch(e){toast('Zoom is not available')}drawStart()},
  swap(){const id=cam.track.getSettings().deviceId,i=cam.backs.findIndex(d=>d.deviceId===id);LS('cam',cam.backs[(i+1)%cam.backs.length].deviceId);startCam()},
  plus(){
    if(!last||!scans.includes(last))return toast('Scan a piece first');
    if(own())return toast('In this count every barcode is one piece');
    const c=last.c;sheet(`<form><h2>Add more pieces</h2><p>${esc(label(c).n)}, ${nf((T.get(norm(c))||{n:0}).n)} counted so far</p><div class="row">${[1,2,3,5,10].map(n=>`<button type="button" data-n="${n}">+${n}</button>`).join('')}</div><label class="f">Other number<input name="n" type="number" inputmode="numeric" min="1" max="9999"></label><div class="row"><button type="button" data-x>Cancel</button><button class="main">Add</button></div></form>`,e=>{const b=e.target.closest('[data-n]');if(b)go(+b.dataset.n)});
    const go=n=>{dlg.close();if(n>0){add(c,Math.round(n),{force:true});gate.hold(c,performance.now())}};dlg.querySelector('form').onsubmit=e=>{e.preventDefault();go(+new FormData(e.target).get('n'))}},
  type(){sheet(`<form><h2>Type the barcode</h2><label class="f">Barcode<input name="c" required autocomplete="off" autocapitalize="characters"></label><p class="mute">A Bluetooth scanner also works here.</p><div class="row"><button type="button" data-x>Close</button><button class="main">Add</button></div></form>`);
    const i=dlg.querySelector('input');i.focus();dlg.querySelector('form').onsubmit=e=>{e.preventDefault();const v=i.value.trim();i.value='';i.focus();if(v)add(v).then(()=>toast($('#last h2').textContent+': '+$('#last .num').textContent))}},
  list:loadList,excel:()=>excel().catch(e=>toast(e.message)),
  send(){const m=scans.filter(s=>s.dev===DEV);give(new Blob([E.toTeam(m)],{type:'text/csv'}),safe(C.name+' '+(C.who||'phone'))+'.csv')},
  async merge(){const f=await pickFile('.csv,text/csv,text/comma-separated-values');if(!f)return;let r;try{r=E.fromTeam(await f.text())}catch(e){return sheet(`<div class="b"><h2>Could not add this file</h2><p>${esc(e.message)} On the other phone, open More and tap Send my count.</p><button data-x>Close</button></div>`)}
    r=r.filter(s=>s.dev!==DEV);if(!r.length)return toast('This is the count from this same phone');
    const devs=new Set(r.map(s=>s.dev)),old=scans.filter(s=>devs.has(s.dev));
    r=r.map(s=>({...s,id:C.id+':'+s.id,cid:C.id}));
    await tx('scans','readwrite',st=>{old.forEach(s=>st.delete(s.id));r.forEach(s=>st.put(s))});
    r.forEach(s=>{if(!C.secs.includes(s.sec))C.secs.push(s.sec)});await put('counts',C);
    scans=scans.filter(s=>!devs.has(s.dev)).concat(r).sort((a,b)=>a.t-b.t);retally();draw();toast(nf(r.reduce((a,s)=>a+s.q,0))+' pieces added from '+(r[0].who||'the other phone'))},
  async close(){if(!C.closed&&!await ask('Finish this count?','No more pieces can be scanned until you reopen it.','Finish count'))return;C.closed=!C.closed;await put('counts',C);draw()},
  async clearsec(){const m=scans.filter(s=>s.dev===DEV&&s.sec===C.sec),n=m.reduce((a,s)=>a+s.q,0);if(!m.length)return toast('Nothing scanned on this phone in '+C.sec);
    if(!await ask('Count '+C.sec+' again?','This removes the '+nf(n)+' pieces scanned there on this phone. It cannot be undone.','Remove and recount',1))return;await del('scans',m.map(s=>s.id));scans=scans.filter(s=>!m.includes(s));retally();last=null;gate.reset();tab='scan';draw()},
  async delete(){if(!await ask('Delete this count?',nf(pcs())+' counted pieces will be removed from this phone. It cannot be undone.','Delete count',1))return;const id=C.id;await del('scans',scans.map(s=>s.id));await del('lists',id);await del('counts',id);location.hash=''}
};
app.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.a)acts[d.a]();else if(d.tab){tab=d.tab;draw()}else if(d.open)location.hash='#'+d.open;else if(d.f){filter=d.f;const m=$('main'),y=m.scrollTop;draw();$('main').scrollTop=y}else if(d.item)itemSheet(d.item)});
app.addEventListener('change',async e=>{const k=e.target.dataset.set;if(!k)return;
  if(k==='sound')return LS('mute',e.target.checked?'0':'1');C[k]=k==='gap'?+e.target.value:e.target.checked;await put('counts',C);newGate()});
async function route(){const id=location.hash.slice(1);if(dlg.open)dlg.close();stopCam();await busy;if(id&&await load(id)){tab='scan';draw()}else home()}
addEventListener('hashchange',route);
(async()=>{try{db=await openDb()}catch(e){app.innerHTML='<main><div class="card"><h2>Cannot save on this phone</h2><p>Private browsing may be on. Open the app in a normal window.</p></div></main>';return}route()})();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
