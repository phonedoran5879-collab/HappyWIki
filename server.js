// 승인제 공유 위키 서버 (Node 18+, 외부 패키지 없음). 저장: data/db.json, 사진: data/uploads/
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const PORT=process.env.PORT||3000,DIR=process.env.DATA_DIR||path.join(__dirname,"data"),UP=path.join(DIR,"uploads"),DBF=path.join(DIR,"db.json");
if(!(process.env.UPSTASH_REDIS_REST_URL&&process.env.UPSTASH_REDIS_REST_TOKEN))fs.mkdirSync(UP,{recursive:true});
// 저장소: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 이 있으면 Upstash Redis(무료 호스팅용), 없으면 data 폴더
const RURL=process.env.UPSTASH_REDIS_REST_URL,RTOK=process.env.UPSTASH_REDIS_REST_TOKEN,REMOTE=!!(RURL&&RTOK);
const rcmd=async a=>{const r=await fetch(RURL,{method:"POST",headers:{Authorization:"Bearer "+RTOK,"Content-Type":"application/json"},body:JSON.stringify(a)});const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||"redis "+r.status);return j.result};
// 실시간 백업: BACKUP_REPO(예: 내아이디/happy-wiki-data) + BACKUP_TOKEN 이 있으면 GitHub 비공개 저장소에 계속 백업/복원
const BREPO=process.env.BACKUP_REPO,BTOK=process.env.BACKUP_TOKEN,BBR=process.env.BACKUP_BRANCH||"main",GHAPI=process.env.GH_API||"https://api.github.com",BACKUP=!REMOTE&&!!(BREPO&&BTOK);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const gh=(m,p,b,raw)=>fetch(GHAPI+"/repos/"+BREPO+"/contents/"+p+(m==="GET"?"?ref="+encodeURIComponent(BBR):""),{method:m,headers:{Authorization:"Bearer "+BTOK,Accept:raw?"application/vnd.github.raw+json":"application/vnd.github+json","User-Agent":"happy-wiki-backup","X-GitHub-Api-Version":"2022-11-28"},body:b?JSON.stringify(b):undefined});
const shas={};
async function ghPut(p,buf){
  for(let i=0;i<3;i++){
    const r=await gh("PUT",p,{message:"backup "+new Date().toISOString(),content:buf.toString("base64"),branch:BBR,sha:shas[p]});
    if(r.ok){shas[p]=(await r.json()).content.sha;return}
    if(r.status===409||r.status===422){const g=await gh("GET",p);shas[p]=g.ok?(await g.json()).sha:undefined;continue}
    throw new Error("GitHub "+r.status+(r.status===401||r.status===403||r.status===404?" (토큰/저장소 권한 확인)":""))}
  throw new Error("GitHub 충돌")}
let bDirty=false,bBusy=false,bLast="",bNext=0,bErr=0,bTimer=null,bOk=0;const imgQ=[];
function snapshot(){const x=JSON.parse(JSON.stringify(db));x.tokens=[];if(x.settings)delete x.settings.adminPw;return JSON.stringify(x)}
function kick(){if(!BACKUP||bTimer||bBusy)return;bTimer=setTimeout(run,Math.max(1500,bNext-Date.now()))}
async function run(){bTimer=null;if(bBusy)return;bBusy=true;
  try{
    let imgErr=null;
    while(imgQ.length){try{await ghPut("uploads/"+imgQ[0].n,imgQ[0].buf);imgQ.shift()}catch(e){imgErr=e;break}}
    if(bDirty){bDirty=false;const s=snapshot();if(s!==bLast){await ghPut("db.json",Buffer.from(s));bLast=s;bOk=Date.now()}}
    if(imgErr)throw imgErr;
    bErr=0;bNext=Date.now()+8000}
  catch(e){console.error("백업 실패(자동 재시도):",e.message);bDirty=true;bErr=Math.min((bErr||8000)*2,300000);bNext=Date.now()+bErr}
  bBusy=false;if(bDirty||imgQ.length)kick()}
function backupSoon(){if(BACKUP){bDirty=true;kick()}}
async function drain(){if(!BACKUP)return;clearTimeout(bTimer);bTimer=null;bDirty=true;for(let i=0;i<30&&(bBusy||bDirty||imgQ.length);i++){if(bBusy)await sleep(300);else{const e0=bErr;await run();if(bErr&&bErr!==e0||bErr)await sleep(500)}}}
async function restoreBackup(){
  const r=await gh("GET","db.json",null,true);
  if(r.status===404)return null;
  if(!r.ok)throw new Error("GitHub 백업 읽기 실패 "+r.status+" (BACKUP_REPO/BACKUP_TOKEN 확인)");
  const t=await r.text();JSON.parse(t);return t}
let db={pages:{},revs:{}},ADMIN_PW="";
async function load(){
  if(REMOTE){const s=await rcmd(["GET","wiki:db"]);if(s)db=JSON.parse(s)}
  else{
    let got=false;
    if(BACKUP){const t=await restoreBackup();if(t){db=JSON.parse(t);got=true;bLast=t;console.log("GitHub 백업에서 복원했어요 (문서 "+Object.keys(db.pages||{}).length+"개)")}}
    if(!got){try{db=JSON.parse(fs.readFileSync(DBF,"utf8"))}catch{}}}
  db.settings=db.settings||{name:"행복한 서버 위키"};db.pending=db.pending||[];db.tokens=db.tokens||[];db.users=db.users||{};
  db.board=db.board||{};db.board.posts=db.board.posts||{};db.board.winners=db.board.winners||{};db.board.seq=db.board.seq||0;db.board.nicks=db.board.nicks||{};for(const p of Object.values(db.board.posts))p.likes=p.likes.filter(l=>l[3]!=="r");db.board.reports=db.board.reports||[];db.board.notes=db.board.notes||{};
  if(!db.settings.salt)db.settings.salt=crypto.randomBytes(8).toString("hex");if(!db.settings.skey)db.settings.skey=crypto.randomBytes(24).toString("hex");
  ADMIN_PW=process.env.ADMIN_PASSWORD||(db.settings.adminPw=db.settings.adminPw||crypto.randomBytes(4).toString("hex"))}
const flush=()=>{const s=JSON.stringify(db);if(REMOTE)return rcmd(["SET","wiki:db",s]);return new Promise(ok=>fs.writeFile(DBF+".tmp",s,e=>{if(!e)fs.rename(DBF+".tmp",DBF,()=>ok());else ok()}))};
let tm,ver=1,saving=Promise.resolve();
function persist(light){if(!light)backupSoon();clearTimeout(tm);tm=setTimeout(()=>{saving=saving.then(flush).catch(e=>{console.error("저장 실패:",e.message);setTimeout(persist,5000)})},300)}
const imgCache=new Map();
process.on("uncaughtException",e=>console.error("오류:",e.message));
process.on("SIGTERM",async()=>{clearTimeout(tm);try{await saving;await flush();await Promise.race([drain(),sleep(20000)])}catch{}process.exit(0)});
const list=()=>Object.entries(db.pages).map(([id,p])=>({id,...p}));
const body=(req,max)=>new Promise((ok,no)=>{const c=[];let n=0;req.on("data",d=>{n+=d.length;if(n>max){no(new Error("too big"));req.destroy()}else c.push(d)});req.on("end",()=>ok(Buffer.concat(c)));req.on("error",no)});
const json=async(req,max)=>JSON.parse((await body(req,max)).toString()||"{}");
const MIME={".png":"image/png",".jpg":"image/jpeg",".gif":"image/gif",".webp":"image/webp"};
const EXT={"image/png":".png","image/jpeg":".jpg","image/gif":".gif","image/webp":".webp"};
const send=(res,code,obj)=>{res.writeHead(code,{"Content-Type":"application/json"});res.end(JSON.stringify(obj))};
const str=(v,n)=>String(v==null?"":v).slice(0,n);
const isAdmin=req=>!!req.headers["x-admin"]&&db.tokens.includes(req.headers["x-admin"]);
const cid=req=>str(req.headers["x-client"],40);
const b64u=b=>Buffer.from(b).toString("base64url"),SESS=60*864e5;
const sig=(u,iat)=>crypto.createHmac("sha256",db.settings.skey).update(u.id+"|"+iat+"|"+(u.pv||0)).digest("base64url");
const mkTok=u=>{const iat=Date.now();return b64u(u.id+"|"+iat)+"."+sig(u,iat)};
function userOf(req){const t=str(req.headers["x-user"],200),i=t.indexOf(".");if(i<1)return null;let p;try{p=Buffer.from(t.slice(0,i),"base64url").toString().split("|")}catch(e){return null}
  const u=db.users[p[0]],iat=+p[1];if(!u||!(iat>Date.now()-SESS))return null;const a=Buffer.from(t.slice(i+1)),b=Buffer.from(sig(u,iat));return a.length===b.length&&crypto.timingSafeEqual(a,b)?u:null}
const pwHash=(pw,salt)=>crypto.scryptSync(String(pw),salt,32).toString("hex");
const pwOk=(u,pw)=>{const a=Buffer.from(pwHash(pw,u.salt)),b=Buffer.from(u.hash);return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const pubUser=u=>u?{id:u.id,nick:u.nick}:null;
const fails={};
function addPending(req,p){const c=cid(req),now=Date.now(),i=db.pending.findIndex(x=>x.cid===c&&x.type===p.type&&x.pageId===p.pageId);
  if(i>=0)Object.assign(db.pending[i],p,{t:now});else db.pending.push(Object.assign({id:crypto.randomBytes(5).toString("hex"),cid:c,t:now},p));
  if(db.pending.length>300)db.pending.shift();persist();ver++}
function applyPage(id,d){const old=db.pages[id],now=Date.now(),n=Object.assign({},old||{created:now});
  if(d.title!==undefined)n.title=str(d.title,200);if(d.html!==undefined)n.html=str(d.html,1e6);n.updated=now;
  if(n.title===undefined)n.title="새 문서";if(n.html===undefined)n.html="";db.pages[id]=n}
function approveItem(q){
  if(q.type==="name"){db.settings.name=q.name;return null}
  if(q.type==="delete"){delete db.pages[q.pageId];delete db.revs[q.pageId];db.pending=db.pending.filter(x=>x.pageId!==q.pageId||x.id===q.id);return null}
  if(taken(q.pageId,q.title))return "title";
  if(q.type==="edit"&&!db.pages[q.pageId])return "gone";
  const old=db.pages[q.pageId];
  if(old){const r=db.revs[q.pageId]=db.revs[q.pageId]||[];r.unshift({id:String(Date.now()),title:old.title,html:old.html,t:Date.now()});r.length=Math.min(r.length,30)}
  applyPage(q.pageId,q);return null}
// ---- 자유갤러리 ----
const KST=9*36e5,mkey=t=>new Date(t+KST).toISOString().slice(0,7);
let bver=1,wMemo="";
const hsh=x=>crypto.createHash("sha256").update((db.settings.salt||"")+x).digest("hex").slice(0,16);
const ipOf=req=>str(req.headers["cf-connecting-ip"]||req.headers["x-forwarded-for"]||req.socket.remoteAddress,80).split(",")[0].trim();
function claim(c,u){if(!c)return;const old=hsh("c"+c),nu=hsh("u"+u.id),B=db.board;if(old===nu)return;let ch=false;
  for(const p of Object.values(B.posts)){if(p.o===old){p.o=nu;p.mem=true;ch=true}for(const k of p.cmts)if(k.o===old){k.o=nu;k.mem=true;ch=true}
    const dup=p.likes.some(l=>l[0]===nu);p.likes=p.likes.filter(l=>l[0]!==old||!dup);for(const l of p.likes)if(l[0]===old){l[0]=nu;ch=true}}
  delete B.nicks[old];B.nicks[nu]=u.nick;if(B.notes[old]){B.notes[nu]=(B.notes[nu]||[]).concat(B.notes[old]).sort((a,b)=>b.t-a.t).slice(0,50);delete B.notes[old];ch=true}if(ch)bver++;persist()}
const REASONS=["욕설/비방","음란/불쾌","광고/스팸","도배","개인정보","기타"];
function repGroups(){const B=db.board,out=new Map();
  B.reports=B.reports.filter(r=>{const p=B.posts[r.no];return p&&(!r.cid||p.cmts.some(k=>k.id===r.cid))});
  for(const r of B.reports){const key=r.no+":"+r.cid;let g=out.get(key);if(!g){const p=B.posts[r.no],k=r.cid?p.cmts.find(k=>k.id===r.cid):null,src=k||p;
    g={kind:r.cid?"comment":"post",no:r.no,cid:r.cid||0,title:p.title,nick:B.nicks[src.o]||src.nick,text:src.text.replace(/\[img:[^\]]*\]/g,"[사진]").slice(0,500),n:0,list:[],last:0};out.set(key,g)}
    g.n++;g.last=Math.max(g.last,r.t);g.list.push({reason:r.reason,detail:r.detail||"",t:r.t})}
  return[...out.values()].sort((a,b)=>b.last-a.last)}
const meOf=req=>{const u=userOf(req),c=cid(req);return u?hsh("u"+u.id):c?hsh("c"+c):""};
function note(to,kind,x,nick,cd){if(!to)return;const L=db.board.notes[to]=db.board.notes[to]||[];L.unshift({id:crypto.randomBytes(4).toString("hex"),kind,no:x.no,cid:cd||0,title:x.title.slice(0,40),nick,t:Date.now(),r:0});if(L.length>50)L.length=50}
const lastHit=new Map(),viewSeen=new Map();
function tooSoon(k,ms){const n=Date.now(),l=lastHit.get(k)||0;if(n-l<ms)return true;lastHit.set(k,n);if(lastHit.size>8000)for(const[a,b]of lastHit)if(n-b>6e4)lastHit.delete(a);return false}
const clean1=(v,n)=>str(v,n).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"");
const W={m:1,b:-1};
function monthRank(key){const out=[];
  for(const p of Object.values(db.board.posts)){const vs=p.likes.filter(l=>mkey(l[2])===key);const n=vs.reduce((a,l)=>a+W[l[3]||"m"],0);if(n>0)out.push({p,n,reach:Math.max(...vs.map(l=>l[2]))})}
  return out.sort((a,b)=>b.n-a.n||a.reach-b.reach)}
function ensureWinners(){const B=db.board,cur=mkey(Date.now()),memo=bver+":"+cur;if(memo===wMemo)return;wMemo=memo;
  const keys=new Set();for(const p of Object.values(B.posts))for(const l of p.likes)keys.add(mkey(l[2]));
  let ch=false;for(const k of keys){if(k>=cur||B.winners[k])continue;const r=monthRank(k)[0];if(r){B.winners[k]={no:r.p.no,title:r.p.title,nick:r.p.nick,n:r.n};ch=true}}
  if(ch)persist()}
const winNos=()=>{const m={};for(const[k,w]of Object.entries(db.board.winners))(m[w.no]=m[w.no]||[]).push(k);return m};
const taken=(id,t)=>Object.entries(db.pages).some(([k,p])=>k!==id&&(p.title||"").trim().toLowerCase()===String(t).trim().toLowerCase());
const server=http.createServer(async(req,res)=>{
  try{
    if(!ready){res.writeHead(503,{"Content-Type":"text/plain; charset=utf-8"});return res.end("위키 저장소(Upstash)에 연결하지 못했어요.\n오류: "+(loadErr||"연결 중…")+"\nRender의 Environment에서 UPSTASH_REDIS_REST_URL(https://로 시작)과 UPSTASH_REDIS_REST_TOKEN 값을 확인하세요.")}
    const p=new URL(req.url,"http://x").pathname,ad=isAdmin(req);
    res.setHeader("X-Content-Type-Options","nosniff");
    if(req.method==="GET"&&!p.startsWith("/api/")&&!p.startsWith("/uploads/")){
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'"});
      const f=[path.join(__dirname,"index.html"),path.join(__dirname,"public","index.html")].find(x=>fs.existsSync(x));
      if(!f){res.end("index.html 파일을 찾지 못했어요. GitHub 저장소 맨 위에 index.html(또는 public/index.html)이 올라가 있는지 확인하세요.");return}
      return fs.createReadStream(f).on("error",()=>res.end()).pipe(res)}
    if(p.startsWith("/uploads/")){const f=path.basename(p),ext=path.extname(f);if(!MIME[ext]||!/^[a-f0-9]{16}\.[a-z]+$/.test(f))return send(res,404,{});
      const h={"Content-Type":MIME[ext],"Cache-Control":"public,max-age=31536000,immutable"};
      if(REMOTE){let buf=imgCache.get(f);if(!buf){const b64=await rcmd(["GET","wiki:img:"+f]);if(!b64)return send(res,404,{});buf=Buffer.from(b64,"base64");if(imgCache.size>40)imgCache.delete(imgCache.keys().next().value);imgCache.set(f,buf)}
        res.writeHead(200,h);return res.end(buf)}
      const fp=path.join(UP,f);
      if(BACKUP&&!fs.existsSync(fp)){const r=await gh("GET","uploads/"+f,null,true);if(!r.ok)return send(res,404,{});fs.writeFileSync(fp,Buffer.from(await r.arrayBuffer()))}
      res.writeHead(200,h);return fs.createReadStream(fp).on("error",()=>res.end()).pipe(res)}
    if(p==="/api/state"){const q=+new URL(req.url,"http://x").searchParams.get("v"),c=cid(req);res.setHeader("Cache-Control","no-store");
      const nu=(db.board.notes[meOf(req)]||[]).filter(n=>!n.r).length;
      if(q===ver)return send(res,200,{ver,bver,admin:ad,nu});
      return send(res,200,{ver,bver,admin:ad,nu,pages:list(),name:db.settings.name,nl:!!db.settings.needLogin,rp:ad?repGroups().length:0,pending:ad?db.pending.map(({cid,...r})=>r):[],mine:ad?[]:db.pending.filter(x=>x.cid===c).map(({cid,...r})=>r)})}
    if(p==="/api/login"&&req.method==="POST"){
      const ip=str(req.headers["cf-connecting-ip"]||req.headers["x-forwarded-for"]||req.socket.remoteAddress,80).split(",")[0],f=fails[ip]||{n:0,t:0};
      if(Date.now()-f.t>6e5)f.n=0;if(f.n>=5)return send(res,429,{error:"later"});
      const d=await json(req,1e4);
      if(String(d.pw)===ADMIN_PW){const tk=crypto.randomBytes(16).toString("hex");db.tokens=db.tokens.concat(tk).slice(-20);persist();return send(res,200,{token:tk})}
      f.n++;f.t=Date.now();fails[ip]=f;return send(res,401,{error:"wrong"})}
    if(p==="/api/logout"&&req.method==="POST"){db.tokens=db.tokens.filter(t=>t!==req.headers["x-admin"]);persist();return send(res,200,{})}
    if(p==="/api/upload"&&req.method==="POST"){
      const ext=EXT[(req.headers["content-type"]||"").split(";")[0]];if(!ext)return send(res,415,{error:"image only"});
      const n=crypto.randomBytes(8).toString("hex")+ext,buf=await body(req,REMOTE?6e6:15e6);
      if(REMOTE)await rcmd(["SET","wiki:img:"+n,buf.toString("base64")]);else{fs.writeFileSync(path.join(UP,n),buf);if(BACKUP){imgQ.push({n,buf});kick()}}
      return send(res,200,{url:"/uploads/"+n})}
    if(p==="/api/signup"&&req.method==="POST"){
      const d=await json(req,2e3),id=str(d.id,20).trim().toLowerCase(),pw=str(d.pw,80),nick=clean1(d.nick,12).trim(),c=cid(req),ip=ipOf(req);
      if(!/^[a-z0-9_]{3,16}$/.test(id))return send(res,400,{error:"아이디는 영문 소문자·숫자·_ 3~16자로 만들어 주세요"});
      if(pw.length<6)return send(res,400,{error:"비밀번호는 6자 이상으로 해 주세요"});
      if(nick.length<2)return send(res,400,{error:"닉네임은 2자 이상 12자 이하로 해 주세요"});
      if(!ad&&/관리자|운영자|admin|👑/i.test(nick))return send(res,400,{error:"사용할 수 없는 닉네임이에요"});
      if(db.users[id])return send(res,409,{error:"이미 있는 아이디예요"});
      if(Object.values(db.users).some(u=>u.nick.toLowerCase()===nick.toLowerCase()))return send(res,409,{error:"이미 쓰고 있는 닉네임이에요"});
      if(Object.keys(db.users).length>=5000)return send(res,400,{error:"가입자가 너무 많아요"});
      if(tooSoon("su"+ip,15000))return send(res,429,{error:"잠시 후 다시 시도하세요"});
      const salt=crypto.randomBytes(12).toString("hex"),u=db.users[id]={id,salt,hash:pwHash(pw,salt),nick,t:Date.now(),pv:0};
      claim(c,u);persist();return send(res,200,{token:mkTok(u),user:pubUser(u)})}
    if(p==="/api/ulogin"&&req.method==="POST"){
      const ip="u"+ipOf(req),f=fails[ip]||{n:0,t:0};if(Date.now()-f.t>6e5)f.n=0;if(f.n>=8)return send(res,429,{error:"시도 횟수가 너무 많아요. 잠시 후 다시 해 주세요"});
      const d=await json(req,2e3),u=db.users[str(d.id,20).trim().toLowerCase()];
      if(!u||!pwOk(u,d.pw||"")){f.n++;f.t=Date.now();fails[ip]=f;return send(res,401,{error:"아이디 또는 비밀번호가 틀렸어요"})}
      claim(cid(req),u);return send(res,200,{token:mkTok(u),user:pubUser(u)})}
    if(p==="/api/me"&&req.method==="GET"){return send(res,200,{user:pubUser(userOf(req)),needLogin:!!db.settings.needLogin})}
    if(p==="/api/me/nick"&&req.method==="POST"){const u=userOf(req);if(!u)return send(res,401,{error:"로그인이 필요해요"});
      const nick=clean1((await json(req,1e3)).nick,12).trim();if(nick.length<2)return send(res,400,{error:"닉네임은 2자 이상 12자 이하로 해 주세요"});
      if(!ad&&/관리자|운영자|admin|👑/i.test(nick))return send(res,400,{error:"사용할 수 없는 닉네임이에요"});
      if(Object.values(db.users).some(x=>x!==u&&x.nick.toLowerCase()===nick.toLowerCase()))return send(res,409,{error:"이미 쓰고 있는 닉네임이에요"});
      u.nick=nick;db.board.nicks[hsh("u"+u.id)]=nick;bver++;persist();return send(res,200,{user:pubUser(u)})}
    if(p==="/api/me/pw"&&req.method==="POST"){const u=userOf(req);if(!u)return send(res,401,{error:"로그인이 필요해요"});
      const d=await json(req,1e3),pw=str(d.pw,80);if(pw.length<6)return send(res,400,{error:"새 비밀번호는 6자 이상으로 해 주세요"});
      if(!pwOk(u,d.old||""))return send(res,403,{error:"현재 비밀번호가 틀렸어요"});
      u.salt=crypto.randomBytes(12).toString("hex");u.hash=pwHash(pw,u.salt);u.pv=(u.pv||0)+1;persist();return send(res,200,{token:mkTok(u)})}
    if(p==="/api/settings/login"&&req.method==="POST"){if(!ad)return send(res,401,{});db.settings.needLogin=!!(await json(req,500)).on;persist();ver++;return send(res,200,{needLogin:db.settings.needLogin})}
    if(p==="/api/settings"&&req.method==="PUT"){const n=str((await json(req,1e4)).name,40).trim();if(!n)return send(res,400,{error:"empty"});
      if(ad){db.settings.name=n;persist();ver++;return send(res,200,{name:n})}
      addPending(req,{type:"name",name:n});return send(res,202,{pending:true})}
    if(p.startsWith("/api/board/")){
      const B=db.board,c=cid(req),user=userOf(req),me=user?hsh("u"+user.id):c?hsh("c"+c):"",ip=hsh("i"+ipOf(req)),sub=p.slice(11),u=new URL(req.url,"http://x").searchParams;
      ensureWinners();const wn=winNos();
      const nk=x=>B.nicks[x.o]||x.nick,cnt=(x,t)=>x.likes.filter(l=>(l[3]||"m")===t).length,score=x=>cnt(x,"m")-cnt(x,"b");
      const item=x=>({no:x.no,title:x.title,nick:nk(x),adm:!!x.adm,mem:!!x.mem,ipt:x.mem||x.adm?"":(x.oip||"").slice(0,6),t:x.t,views:x.views||0,likes:score(x),m:cnt(x,"m"),b:cnt(x,"b"),cmt:x.cmts.length,notice:!!x.notice,img:x.text.includes("[img:"),vid:/(?:youtu\.be\/|youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|embed\/|live\/))[\w-]{11}/i.test(x.text),crown:wn[x.no]||[]});
      const needL=()=>db.settings.needLogin&&!user&&!ad,LOGIN_ERR={error:"로그인이 필요해요. 오른쪽 위 '로그인'을 눌러 주세요",login:true};
      const nickOf=v=>user?user.nick:clean1(v,12).trim()||"ㅇㅇ",badNick=n=>!ad&&!user&&(/관리자|운영자|admin|👑/i.test(n)||Object.values(db.users).some(u=>u.nick.toLowerCase()===n.toLowerCase()));
      if(sub==="list"&&req.method==="GET"){
        const q=str(u.get("q"),60).trim().toLowerCase(),sort=u.get("sort")==="best"?"best":"new",pg=Math.max(1,parseInt(u.get("page"))||1),PER=20;
        let all=Object.values(B.posts);
        if(q)all=all.filter(x=>x.title.toLowerCase().includes(q)||x.text.toLowerCase().includes(q)||nk(x).toLowerCase().includes(q));
        const plain=!q&&sort==="new",notices=(plain&&pg===1)?all.filter(x=>x.notice).sort((a,b)=>b.no-a.no):[];
        const rest=(plain?all.filter(x=>!x.notice):all).sort(sort==="best"?(a,b)=>score(b)-score(a)||b.no-a.no:(a,b)=>b.no-a.no);
        const total=rest.length,pages=Math.max(1,Math.ceil(total/PER));
        return send(res,200,{items:notices.map(item).concat(rest.slice((pg-1)*PER,pg*PER).map(item)),total,pages,page:pg})}
      if(sub==="rank"&&req.method==="GET"){const cur=mkey(Date.now());
        const top=monthRank(cur).slice(0,10).map(r=>({no:r.p.no,title:r.p.title,nick:nk(r.p),n:r.n}));
        const hall=Object.entries(B.winners).sort((a,b)=>a[0]<b[0]?1:-1).slice(0,12).map(([k,w])=>({month:k,...w}));
        return send(res,200,{month:cur,top,hall,last:hall[0]||null})}
      if(sub==="reports"&&req.method==="GET"){if(!ad)return send(res,401,{error:"관리자만 볼 수 있어요"});return send(res,200,{items:repGroups()})}
      if(sub==="reports/dismiss"&&req.method==="POST"){if(!ad)return send(res,401,{error:"관리자만 할 수 있어요"});
        const d=await json(req,500),no=+d.no,cd=+d.cid||0;B.reports=B.reports.filter(r=>!(r.no===no&&(r.cid||0)===cd));bver++;ver++;persist();return send(res,200,{})}
      if(sub==="notes"&&req.method==="GET"){return send(res,200,{items:(B.notes[me]||[]).slice(0,50)})}
      if(sub==="notes/read"&&req.method==="POST"){const d=await json(req,300).catch(()=>({})),L=B.notes[me]||[];L.forEach(n=>{if(!d.id||n.id===d.id)n.r=1});persist(true);return send(res,200,{})}
      if(sub==="notes/clear"&&req.method==="POST"){delete B.notes[me];persist(true);return send(res,200,{})}
      if(sub==="nick"&&req.method==="POST"){
        if(!c)return send(res,400,{error:"잘못된 요청이에요"});
        const d=await json(req,2e3),n=nickOf(d.nick);if(badNick(n))return send(res,400,{error:"사용할 수 없는 닉네임이에요"});
        if(tooSoon("n"+me,1500))return send(res,429,{error:"잠시 후 다시 시도하세요"});
        if(B.nicks[me]!==n){B.nicks[me]=n;bver++;persist()}return send(res,200,{nick:n})}
      if(sub==="post"&&req.method==="POST"){
        if(needL())return send(res,401,LOGIN_ERR);
        if(!c)return send(res,400,{error:"잘못된 요청이에요"});
        const d=await json(req,1e5),t=clean1(d.title,100).trim(),tx=clean1(d.text,20000).trim(),nick=nickOf(d.nick);
        if(!t||!tx)return send(res,400,{error:"제목과 내용을 입력하세요"});
        if(badNick(nick))return send(res,400,{error:"사용할 수 없는 닉네임이에요"});
        if(!ad&&(tooSoon("p"+me,20000)||tooSoon("pi"+ip,6000)))return send(res,429,{error:"글을 너무 빨리 올리고 있어요. 잠시 후 다시 시도하세요"});
        const no=++B.seq;B.posts[no]={no,title:t,text:tx,nick,o:me,oip:ip,t:Date.now(),views:0,likes:[],cmts:[],notice:!!(ad&&d.notice),adm:ad,mem:!!user};B.nicks[me]=nick;
        bver++;persist();return send(res,200,{no})}
      const mm=sub.match(/^post\/(\d+)(?:\/(like|comment|report))?(?:\/(\d+))?$/);
      if(mm){const x=B.posts[mm[1]],act=mm[2];
        if(!x)return send(res,404,{error:"삭제되었거나 없는 글이에요"});
        const mine=!!me&&x.o===me,can=ad||mine;
        if(!act&&req.method==="GET"){
          if(u.get("nv")!=="1"&&c){const k=me+":"+x.no,n=Date.now();if(!(viewSeen.get(k)>n-18e5)){viewSeen.set(k,n);x.views=(x.views||0)+1;persist(true)}if(viewSeen.size>20000)viewSeen.clear()}
          return send(res,200,{post:Object.assign(item(x),{text:x.text,mine,can,notice:!!x.notice,edited:x.edited||0,my:(x.likes.find(l=>l[0]===me)||[])[3]||(x.likes.some(l=>l[0]===me)?"m":""),pin:x.pin||0,
            cmts:x.cmts.slice().sort((a,b)=>(b.id===x.pin)-(a.id===x.pin)).map(k=>({id:k.id,nick:B.nicks[k.o]||k.nick,adm:!!k.adm,mem:!!k.mem,ipt:k.mem||k.adm?"":(k.oi||"").slice(0,6),par:k.par||0,rt:k.par?((x.cmts.find(y=>y.id===k.par)||{}).nick&&(B.nicks[(x.cmts.find(y=>y.id===k.par)).o]||x.cmts.find(y=>y.id===k.par).nick)):"",au:!!k.o&&k.o===x.o,mine:!!me&&k.o===me,ed:k.ed||0,pin:k.id===x.pin,text:k.text,t:k.t,can:ad||(!!me&&k.o===me)}))})})}
        if(!act&&req.method==="PATCH"){if(!can)return send(res,403,{error:"수정 권한이 없어요"});
          const d=await json(req,1e5),t=clean1(d.title,100).trim(),tx=clean1(d.text,20000).trim();
          if(!t||!tx)return send(res,400,{error:"제목과 내용을 입력하세요"});
          x.title=t;x.text=tx;if(ad&&d.notice!==undefined)x.notice=!!d.notice;x.edited=Date.now();bver++;persist();return send(res,200,{no:x.no})}
        if(!act&&req.method==="DELETE"){if(!can)return send(res,403,{error:"삭제 권한이 없어요"});delete B.posts[x.no];bver++;persist();return send(res,200,{})}
        if(act==="report"&&req.method==="POST"){
          if(needL())return send(res,401,LOGIN_ERR);if(!me)return send(res,400,{error:"잘못된 요청이에요"});
          const d=await json(req,2e3),cm=d.cmt?x.cmts.find(k=>k.id===+d.cmt):null;if(d.cmt&&!cm)return send(res,404,{error:"댓글이 없어요"});
          if((cm?cm.o:x.o)===me)return send(res,403,{error:"내 글·댓글은 신고할 수 없어요"});
          const reason=REASONS.includes(d.reason)?d.reason:"기타",cd=cm?cm.id:0;
          if(B.reports.some(r=>r.no===x.no&&(r.cid||0)===cd&&r.rh===me))return send(res,409,{error:"이미 신고했어요"});
          if(tooSoon("rp"+me,3000))return send(res,429,{error:"잠시 후 다시 시도하세요"});
          if(B.reports.length>=3000)B.reports.shift();
          B.reports.push({no:x.no,cid:cd,reason,detail:clean1(d.detail,200).trim(),rh:me,t:Date.now()});bver++;ver++;persist();return send(res,200,{})}
        if(act==="like"&&req.method==="POST"){
          if(needL())return send(res,401,LOGIN_ERR);
          if(!c)return send(res,400,{error:"잘못된 요청이에요"});
          if(x.o===me)return send(res,403,{error:"내 글에는 투표할 수 없어요"});
          const d=await json(req,500).catch(()=>({})),ty=["m","b"].includes(d.type)?d.type:"m";
          if(tooSoon("l"+me,700))return send(res,429,{error:"잠시 후 다시 시도하세요"});
          const ex=x.likes.findIndex(l=>l[0]===me);
          if(ex>=0){const was=x.likes[ex][3]||"m";x.likes.splice(ex,1);if(was!==ty){x.likes.push([me,ip,Date.now(),ty])}}
          else{if(x.likes.filter(l=>l[1]===ip).length>=3)return send(res,429,{error:"같은 네트워크에서 투표가 너무 많아요"});x.likes.push([me,ip,Date.now(),ty])}
          bver++;persist();return send(res,200,{})}
        if(act==="comment"&&req.method==="POST"){
          if(needL())return send(res,401,LOGIN_ERR);
          if(!c)return send(res,400,{error:"잘못된 요청이에요"});
          const d=await json(req,2e4),tx=clean1(d.text,560).trim(),nick=nickOf(d.nick);
          if(!tx)return send(res,400,{error:"댓글 내용을 입력하세요"});
          if(badNick(nick))return send(res,400,{error:"사용할 수 없는 닉네임이에요"});
          if(x.cmts.length>=500)return send(res,400,{error:"댓글이 너무 많아요"});
          if(!ad&&tooSoon("c"+me,4000))return send(res,429,{error:"댓글을 너무 빨리 달고 있어요"});
          x.cseq=(x.cseq||0)+1;let par=0;if(d.parent){const pc=x.cmts.find(k=>k.id===+d.parent);if(!pc)return send(res,400,{error:"답글을 달 댓글이 없어요"});par=pc.par||pc.id}
          x.cmts.push({id:x.cseq,nick,text:tx,t:Date.now(),o:me,adm:ad,mem:!!user,oi:ip,par});
          {const pc=par?x.cmts.find(k=>k.id===par):null;if(pc&&pc.o!==me)note(pc.o,"reply",x,nick,x.cseq);if(x.o!==me&&!(pc&&pc.o===x.o))note(x.o,"comment",x,nick,x.cseq)}B.nicks[me]=nick;bver++;persist();return send(res,200,{})}
        if(act==="comment"&&req.method==="PATCH"){const k=x.cmts.find(k=>k.id===+mm[3]);if(!k)return send(res,404,{error:"댓글이 없어요"});
          if(!me||k.o!==me)return send(res,403,{error:"내 댓글만 수정할 수 있어요"});
          const tx=clean1((await json(req,2e4)).text,560).trim();if(!tx)return send(res,400,{error:"댓글 내용을 입력하세요"});
          if(tooSoon("ce"+me,1500))return send(res,429,{error:"잠시 후 다시 시도하세요"});
          k.text=tx;k.ed=Date.now();bver++;persist();return send(res,200,{})}
        if(act==="comment"&&req.method==="PUT"){const k=x.cmts.find(k=>k.id===+mm[3]);if(!k)return send(res,404,{error:"댓글이 없어요"});
          if(!can)return send(res,403,{error:"글쓴이와 관리자만 배댓을 정할 수 있어요"});
          x.pin=x.pin===k.id?0:k.id;if(x.pin&&k.o!==me)note(k.o,"pin",x,nk(x),k.id);bver++;persist();return send(res,200,{pin:x.pin})}
        if(act==="comment"&&req.method==="DELETE"){const k=x.cmts.find(k=>k.id===+mm[3]);if(!k)return send(res,404,{error:"댓글이 없어요"});
          if(!(ad||(!!me&&k.o===me)))return send(res,403,{error:"삭제 권한이 없어요"});
          x.cmts=x.cmts.filter(y=>y!==k&&y.par!==k.id);if(x.pin===k.id)x.pin=0;bver++;persist();return send(res,200,{})}}
      return send(res,404,{error:"not found"})}
    let m=p.match(/^\/api\/pending\/all\/(approve|reject)$/);
    if(m&&req.method==="POST"){if(!ad)return send(res,401,{});
      const items=db.pending.slice().sort((a,b)=>a.t-b.t);let ok=0,skipped=0;
      for(const q of items){if(!db.pending.some(x=>x.id===q.id))continue;
        if(m[1]==="approve"){const e=approveItem(q);if(e){skipped++;continue}}
        db.pending=db.pending.filter(x=>x.id!==q.id);ok++}
      persist();ver++;return send(res,200,{ok,skipped})}
    m=p.match(/^\/api\/pending\/([a-f0-9]{1,20})\/(approve|reject)$/);
    if(m&&req.method==="POST"){if(!ad)return send(res,401,{});
      const i=db.pending.findIndex(x=>x.id===m[1]);if(i<0)return send(res,404,{});const q=db.pending[i];
      if(m[2]==="approve"){const e=approveItem(q);if(e)return send(res,e==="gone"?404:409,{error:e})}
      db.pending=db.pending.filter(x=>x.id!==q.id);persist();ver++;return send(res,200,{})}
    m=p.match(/^\/api\/pages\/([A-Za-z0-9-]{1,40})$/);
    if(m){const id=m[1],c=cid(req),old=db.pages[id],pc=db.pending.find(x=>x.type==="create"&&x.pageId===id&&x.cid===c);
      if(req.method==="DELETE"){
        if(ad){delete db.pages[id];delete db.revs[id];db.pending=db.pending.filter(x=>x.pageId!==id);persist();ver++;return send(res,200,{})}
        if(pc){db.pending=db.pending.filter(x=>x!==pc);persist();ver++;return send(res,202,{pending:true})}
        if(!old)return send(res,404,{});addPending(req,{type:"delete",pageId:id,title:old.title});return send(res,202,{pending:true})}
      if(req.method==="PUT"||req.method==="PATCH"){const d=await json(req,2e6);
        if(req.method==="PATCH"&&!old&&!(pc&&!ad))return send(res,404,{});
        if(ad){applyPage(id,d);persist();ver++;return send(res,200,{id})}
        const base=pc||old||{},rec={type:(old&&!pc)?"edit":"create",pageId:id,
          title:str(d.title!==undefined?d.title:base.title,200),html:str(d.html!==undefined?d.html:base.html,1e6)};
        if(rec.type==="edit")rec.oldTitle=old.title;
        addPending(req,rec);return send(res,202,{pending:true,id})}}
    m=p.match(/^\/api\/revs\/([A-Za-z0-9-]{1,40})$/);
    if(m){const id=m[1];
      if(req.method==="GET")return send(res,200,db.revs[id]||[]);
      if(req.method==="POST"){if(!ad)return send(res,200,{});const d=await json(req,2e6);
        (db.revs[id]=db.revs[id]||[]).unshift({id:String(Date.now()),title:str(d.title,200),html:str(d.html,1e6),t:Date.now()});
        db.revs[id].length=Math.min(db.revs[id].length,30);persist();return send(res,200,{})}}
    send(res,404,{error:"not found"})
  }catch(e){try{send(res,400,{error:String(e.message)})}catch{}}
});
let ready=false,loadErr="";
server.listen(PORT,"0.0.0.0",()=>console.log("서버 시작: 포트 "+PORT+(REMOTE?" (Upstash 저장소 사용)":" (data 폴더 사용)")+(BACKUP?" + GitHub 실시간 백업("+BREPO+")":" / 백업 꺼짐")));
(function boot(){load().then(()=>{ready=true;loadErr="";console.log("저장소 연결 완료, 위키 준비됨");console.log(process.env.ADMIN_PASSWORD?"관리자 비밀번호: ADMIN_PASSWORD 환경변수 값":"관리자 비밀번호: "+ADMIN_PW)}).catch(e=>{loadErr=e.message;console.error("저장소 연결 실패:",e.message,"— UPSTASH_REDIS_REST_URL / TOKEN 값을 확인하세요. 5초 후 재시도");setTimeout(boot,5000)})})();
