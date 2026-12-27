/* Counting rules, kept apart from the screen so they can be tested alone. */
(function(G){
const norm=c=>{c=String(c==null?'':c).trim();return /^\d+$/.test(c)?(c.replace(/^0+/,'')||'0'):c.toUpperCase()};
const WEAK=/39|itf|codabar/i;

/* Turns a stream of camera readings into "one more piece" events.
   A code counts once when it appears, and again only after it has left the view. */
class Gate{
  constructor(o={}){this.gap=o.gap||1200;this.known=o.known||(()=>null);this.reset()}
  reset(){this.locks=new Map();this.cand=null;this.knownAt=-1e9}
  hold(code,t){this.locks.set(norm(code),{t,miss:0})}
  feed(codes,t){
    const seen=new Set(codes.map(c=>norm(c.code)));
    for(const [k,l] of this.locks){
      if(seen.has(k)){l.t=t;l.miss=0}
      else if(++l.miss>=4&&t-l.t>this.gap)this.locks.delete(k);
    }
    const mid=c=>Math.hypot((c.x==null?.5:c.x)-.5,(c.y==null?.5:c.y)-.5);
    const list=codes.map(c=>({c,k:norm(c.code),kn:this.known(norm(c.code))})).sort((a,b)=>(b.kn===true)-(a.kn===true)||mid(a.c)-mid(b.c));
    const p=list[0];
    if(!p)return null;
    if(p.kn===true)this.knownAt=t;
    if(this.locks.has(p.k)){this.cand=null;return null}
    /* A tag can carry the brand's barcode beside ours: ignore the stranger. */
    if(p.kn===false&&t-this.knownAt<1000)return null;
    const c=this.cand;
    if(c&&c.k===p.k&&t-c.t<600){c.n++;c.t=t}else this.cand={k:p.k,n:1,t};
    const need=(p.kn===false?5:2)+(WEAK.test(p.c.fmt||'')?1:0);
    if(this.cand.n<need)return null;
    this.cand=null;this.locks.set(p.k,{t,miss:0});
    return p.c.code;
  }
}

/* Totals per barcode. In "own" mode a barcode is one piece, whoever scanned it. */
function tally(scans,own){
  const m=new Map();
  for(const s of scans){const k=norm(s.c);let e=m.get(k);if(!e)m.set(k,e={code:s.c,n:0,secs:{},t:0});
    e.n+=s.q;e.secs[s.sec]=(e.secs[s.sec]||0)+s.q;if(s.t>e.t)e.t=s.t}
  for(const [k,e] of m){
    for(const x in e.secs)if(!e.secs[x])delete e.secs[x];
    if(own){e.n=e.n>0?1:0;let used=!e.n;for(const x in e.secs){if(used||e.secs[x]<=0)delete e.secs[x];else{e.secs[x]=1;used=true}}}
    if(!e.n&&!Object.keys(e.secs).length)m.delete(k)}
  return m;
}
function index(items){
  const m=new Map();
  for(const i of items){const k=norm(i.c),e=m.get(k);if(e)e.q+=i.q;else m.set(k,{...i})}
  return m;
}
const ST={none:'Not scanned',short:'Short',extra:'Extra',unknown:'Not in list',match:'Matched'};
function report(idx,counted){
  const rows=[],sum={sys:0,cnt:0,none:0,short:0,extra:0,unknown:0,match:0,shortPcs:0,extraPcs:0,value:0,rows:0};
  const add=(code,i,e)=>{
    const sys=i?i.q:0,cnt=e?e.n:0,d=cnt-sys;
    const st=!i?'unknown':d===0?(sys===0?'zero':'match'):d>0?'extra':cnt===0?'none':'short';
    if(st==='zero')return;
    rows.push({code,n:i?i.n:'',s:i?i.s:'',p:i?i.p:0,sys,cnt,d,st,secs:e?e.secs:{}});
    sum.sys+=sys;sum.cnt+=cnt;sum[st]++;sum.rows++;
    if(d<0)sum.shortPcs-=d;else sum.extraPcs+=d;sum.value+=d*(i&&i.p||0);
  };
  for(const [k,i] of idx)add(i.c,i,counted.get(k));
  for(const [k,e] of counted)if(!idx.has(k))add(e.code,null,e);
  return {rows,sum};
}

/* Finds the header row and guesses which column is which in a stock file. */
const GUESS={
  c:[/^(bar ?code|barcode ?no\.?|bar ?code ?number|ean( ?code| ?13)?|upc)$/,/bar ?code|\bean\b|\bupc\b/,/^(item ?code|product ?code|sku|article ?(no|code)\.?)$/],
  q:[/^(closing|stock|current|available|system|book|bal(ance)?|net) ?(stock|qty|quantity|bal(ance)?|pcs)\.?$/,/^(qty|quantity|stock|pcs|pieces|closing|cbs)\.?$/,/qty|quantity|stock|pcs/],
  n:[/^(item|product|article) ?(name|desc(ription)?)?$/,/desc|name|article|item|style|product/],
  s:[/^size$/,/size/],
  p:[/^mrp$/,/mrp/,/price|rate/],
  x:[/^(colou?r|shade)$/,/colou?r|shade/]};
function guess(rows){
  let best={score:-1,head:0,map:{}};
  rows.slice(0,20).forEach((r,i)=>{
    const h=(r||[]).map(v=>String(v==null?'':v).toLowerCase().replace(/[_\-./]+/g,' ').replace(/\s+/g,' ').trim()),map={},used=new Set();
    for(const f of Object.keys(GUESS))for(const re of GUESS[f]){const j=h.findIndex((v,j)=>v&&!used.has(j)&&re.test(v));if(j>=0){map[f]=j;used.add(j);break}}
    const score=(map.c!=null?3:0)+(map.q!=null?2:0)+Object.keys(map).length+h.filter(Boolean).length/100;
    if((map.c!=null||map.q!=null)&&score>best.score)best={score,head:i,map};
  });
  return best;
}
const num=v=>{if(typeof v==='number')return v;const n=parseFloat(String(v==null?'':v).replace(/[,₹\s]/g,''));return isFinite(n)?n:0};
const text=v=>v==null?'':typeof v==='number'?(Number.isInteger(v)?v.toFixed(0):String(v)):String(v).trim();
function readList(rows,head,map){
  const out=[];let skipped=0;
  for(const r of rows.slice(head+1)){
    if(!r||!r.some(v=>v!=null&&v!==''))continue;
    const c=text(r[map.c]).replace(/^'/,'');
    if(!c||/total/i.test(c)){skipped++;continue}
    out.push({c,q:map.q==null?1:num(r[map.q]),n:[map.n,map.x].filter(j=>j!=null).map(j=>text(r[j])).filter(Boolean).join(', '),s:map.s==null?'':text(r[map.s]),p:map.p==null?0:num(r[map.p])});
  }
  return {items:out,skipped};
}
function parseCsv(t){
  const rows=[];let r=[],f='',q=false;t=t.replace(/^\uFEFF/,'');
  for(let i=0;i<t.length;i++){const ch=t[i];
    if(q){if(ch==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=ch}
    else if(ch==='"')q=true;else if(ch===','){r.push(f);f=''}
    else if(ch==='\n'){r.push(f);rows.push(r);r=[];f=''}else if(ch!=='\r')f+=ch}
  if(f||r.length){r.push(f);rows.push(r)}
  return rows;
}
const TEAM=['Stock Take phone file','scan id','phone','person','time','section','barcode','qty'];
const toTeam=scans=>[TEAM,...scans.map(s=>['',s.id,s.dev,s.who,s.t,s.sec,s.c,s.q])].map(r=>r.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
function fromTeam(t){
  const rows=parseCsv(t);
  if(!rows[0]||rows[0][0]!==TEAM[0])throw Error('This is not a Stock Take phone file.');
  return rows.slice(1).filter(r=>r.length>=8&&r[1]&&r[2]&&r[6]&&isFinite(+r[7])).map(r=>({id:r[1],dev:r[2],who:r[3],t:+r[4]||0,sec:r[5],c:r[6],q:+r[7]}));
}
G.E={norm,Gate,tally,index,report,guess,readList,parseCsv,toTeam,fromTeam,ST};
})(typeof window!=='undefined'?window:globalThis);
