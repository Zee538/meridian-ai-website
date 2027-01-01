import {createHash, randomBytes, randomUUID, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {screen} from './deck-view.mjs';
import {launch,service} from './deck-launch.mjs';
const root='https://meridian-aisolutions.com',backend='https://meridian-workspace.rinaristcyr3.chatgpt.site';
const sessionName='__Host-meridian_deck',life=8*3600;
const hash=v=>createHash('sha256').update(v).digest('hex');
const derive=(value,salt)=>promisify(scrypt)(value,salt,64,{N:32768,r:8,p:3,maxmem:96*1024*1024});
const emailOK=s=>/^[a-z0-9._+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,40}$/.test(s)&&s.length<=190;
const security={'cache-control':'private, no-store','netlify-cdn-cache-control':'no-store','x-robots-tag':'noindex, nofollow','referrer-policy':'same-origin','x-frame-options':'DENY','x-content-type-options':'nosniff'};
const jump=(dest,cookie)=>new Response(null,{status:303,headers:{...security,location:'/deck/'+dest,...(cookie===undefined?{}:{'set-cookie':sessionName+'='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+(cookie?life:0)})}});
const json=(ok,status=200)=>new Response(JSON.stringify(ok),{status,headers:{...security,'content-type':'application/json'}});
const fail=(status=403)=>json({ok:false},status);
const fypViews=new Set(['overview','conversations','calls','catalogue','deliveries','notifications','assistant','settings','connections','guide','requests','callback']);
const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function sessionCookie(req){
 const entries=(req.headers.get('cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(sessionName+'='));
 if(entries.length!==1)return null;
 const value=entries[0].slice(sessionName.length+1);
 return validToken(value)?value:null;
}
// A new account version invalidates every browser for this identity without
// overwriting a password change or affecting another company assignment.
async function endSessions(store,email){
 if(!emailOK(email))throw Error('Invalid account');
 const key='accounts/'+hash(email);
 const record=await store.getWithMetadata(key,{type:'json'});
 if(!record)return;
 if(!record.etag)throw Error('Missing account revision');
 const result=await store.setJSON(key,{...record.data,version:randomUUID()},{onlyIfMatch:record.etag});
 if(!result.modified){
  const current=await store.get(key,{type:'json'});
  if(current&&current.version===record.data.version)throw Error('Session invalidation unavailable');
 }
}
const windowTime=15*60000;
async function take(store,key,limit){
 key='traffic/'+hash(key);
 for(let i=0;i<4;i++){
  const previous=await store.getWithMetadata(key,{type:'json'});
  const value=(!previous?.data||previous.data.until<=Date.now())?{n:0,until:Date.now()+windowTime}:previous.data;
  if(value.n>=limit)return false;
  const wrote=await store.setJSON(key,{...value,n:value.n+1},previous?{onlyIfMatch:previous.etag}:{onlyIfNew:true});
  if(wrote.modified)return true;
 }
 return false;
}
async function check(store,sid){
 if(!validToken(sid))return null;
 const auth=await store.get('sessions/'+hash(sid),{type:'json'});
 if(!auth||!Number.isFinite(auth.until)||auth.until<=Date.now()||!auth.version||!emailOK(auth.email||''))return null;
 const u=await store.get('accounts/'+hash(auth.email),{type:'json'});
 if(!u||u.version!==auth.version)return null;
 return {ok:true,id:u.id,email:auth.email};
}
function upstream(path,data,send){
 return send(backend+'/_accounts/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(22000)});
}
async function proxy(path,url,request,token,body,send,store){
 if(path.length>180||!/^\/[a-z0-9.\/-]*$/.test(path)||path.includes('..')||path.includes('//'))return fail();
 const h={'x-meridian-session':token,origin:root,'content-type':request.headers.get('content-type')||'text/plain'};
 const launchFyp=path==='/launch/fyp';
 const frame=launchFyp&&request.headers.get('x-meridian-frame')==='1';
 if(launchFyp&&request.method!=='POST')return fail(405);
 if(frame)h.accept='application/json';
 const resp=await send(backend+'/_meridian'+path+url.search,{method:request.method,headers:h,body,redirect:'manual',signal:AbortSignal.timeout(30000)});
 if(resp.status===401)return path.startsWith('/api/')||frame?fail(401):jump('signin','');
 if(frame){
  if(!resp.ok)return fail([400,403,413].includes(resp.status)?resp.status:503);
  if(!resp.headers.get('content-type')?.startsWith('application/json'))return fail(503);
  const data=await resp.json();
  return validToken(data?.portal_code)?json({portal_code:data.portal_code}):fail(503);
 }
 if(launchFyp&&!resp.ok){
  return screen('signin',resp.status===403?'This account does not have access to FYP. Sign in with an approved email.':'We could not open FYP. Please try again.',resp.status===403?403:503);
 }
 if(resp.status===303){
  const loc=resp.headers.get('location');
  if(path==='/access'&&request.method==='POST'&&loc==='/access?result=revoked'&&resp.headers.get('x-meridian-end-sessions')==='1'){
   const form=new URLSearchParams(body);
   if(form.get('operation')!=='revoke')return fail();
   await endSessions(store,(form.get('email')||'').trim().toLowerCase());
  }
  if(!/^\/(?!\/)/.test(loc||'')||loc.includes('\\')||/sign(?:in|out)-with-chatgpt/i.test(loc))return fail();
  return jump(loc.slice(1));
 }
 if(resp.status>=300&&resp.status<400)return fail(503);
 const headers=new Headers(security);
 // A cross-origin form POST to the portal must carry Meridian's Origin.
 if(launchFyp)headers.set('referrer-policy','strict-origin');
 for(const field of ['content-type','content-security-policy','content-disposition'])if(resp.headers.get(field))headers.set(field,resp.headers.get(field));
 let payload=resp.body;
 if((resp.headers.get('content-type')||'').includes('text/html')){
  payload=await resp.text();
  if(/(?:href|action|src)\s*=\s*["'][^"']*(?:sign(?:in|out)-with-chatgpt|auth\.openai\.com|chatgpt\.com\/auth)/i.test(payload))
   return screen('signin','Please reopen your workspace through Meridian Deck.',503);
  payload=payload.replace(/\b(href|action|src)="\/(?!\/|deck(?:\/|"))/g,'$1="/deck/');
 }
 return new Response(payload,{status:resp.status,headers});
}
export function readDeckAccount(store,email){
 return store.get('accounts/'+hash(email),{type:'json'});
}
export async function authenticateDeckPassword(store,email,password){
 const account=await readDeckAccount(store,email);
 const actual=await derive(password,account?.salt||randomBytes(24).toString('hex'));
 return account&&/^[a-f0-9]{128}$/.test(account.verifier||'')&&timingSafeEqual(actual,Buffer.from(account.verifier,'hex'))?account:null;
}
export async function handle(req,store,ip,send=fetch){
 const url=new URL(req.url),method=req.method;
 if(url.origin!==root||(url.pathname!=='/deck'&&!url.pathname.startsWith('/deck/')))return fail();
 let page=url.pathname.slice(5).replace(/\/$/,'')||'/';
 if(!['GET','POST'].includes(method))return fail(405);
 if(page==='/_identity'){
  if(method!=='POST')return fail(405);
  if(req.headers.has('origin'))return fail();
  const account=await check(store,req.headers.get('x-meridian-session'));
  return account?json(account):fail(401);
 }
 if(page==='/_service')return service(req,store);
 const token=sessionCookie(req);
 if(method==='POST'&&req.headers.get('origin')!==root)return fail();
 if(page==='/open/fyp')page='/launch/fyp';
 if(page.startsWith('/open/'))return launch(req,store,token,page.slice(6));
 if(page==='/logout'){
  if(method!=='POST')return fail(405);
  if(token)await store.delete('sessions/'+hash(token));
  return jump('signin','');
 }
 let raw;
 if(method==='POST'){
  if(Number(req.headers.get('content-length'))>800000)return fail(413);
  raw=await req.text();if(raw.length>800000)return fail(413);
 }
 const gate=['/signin','/request','/activate'].includes(page);
 if(!gate){
  if(!token)return page.startsWith('/api/')||req.headers.has('x-meridian-frame')?fail(401):page==='/'?screen('signin'):jump('signin');
  return proxy(page,url,req,token,raw,send,store);
 }
 const kind=page.slice(1);
 const view=kind==='signin'&&fypViews.has(url.searchParams.get('fyp'))?url.searchParams.get('fyp'):'';
 const entry=(message='',status=200)=>screen(kind,message,status,view);
 if(method==='GET')return entry(url.searchParams.get('set')==='1'?'Your password is ready. Sign in below.':'');
 if(raw.length>1800||!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return fail(415);
 const f=new URLSearchParams(raw),email=(f.get('email')||'').toLowerCase().trim();
 if(!emailOK(email)||f.get('fax'))return entry('Check your email address.',400);
 if(!await take(store,'ip|'+kind+'|'+ip,kind==='request'?6:22)||!await take(store,'account|'+kind+'|'+email,kind==='request'?3:9))return entry('Please wait 15 minutes before trying again.',429);
 if(kind==='request'){
  const name=(f.get('name')||'').trim(),company=(f.get('company')||'').trim();
  if(!name||!company||name.length>80||company.length>90||/[<>\u0000-\u001f]/.test(name+company))return screen('request','Please check your name and company.',400);
  const r=await upstream('request',{email,name,company},send);
  return r.ok&&(await r.json()).ok===true?screen('requested'):screen(kind,'Your request could not be confirmed. Please try again later.',503);
 }
 const pw=f.get('password')||'';
 if(pw.length>128||!pw)return entry('Please enter your password.',400);
 const key='accounts/'+hash(email);
 if(kind==='activate'){
  const code=(f.get('code')||'').trim().toLowerCase();
  if(!/^[a-f0-9]{32}$/.test(code))return screen(kind,'Check the temporary code sent to your email.',400);
  if(pw.length<15||pw.trim().length<15||pw===email||pw===code||pw!==f.get('confirm'))return screen(kind,'Choose a new password of at least 15 characters and enter it twice.',400);
  const record=await store.getWithMetadata(key,{type:'json'});
  const redeemed=await upstream('redeem',{email,code},send);
  if(!redeemed.ok||(await redeemed.json()).ok!==true)return screen(kind,'This code is invalid or expired. Ask Meridian for a new code.',403);
  const salt=randomBytes(24).toString('hex');
  const stored=await store.setJSON(key,{salt,verifier:(await derive(pw,salt)).toString('hex'),version:randomUUID(),id:record?.data?.id||randomUUID()},record?{onlyIfMatch:record.etag}:{onlyIfNew:true});
  if(!stored.modified)return screen(kind,'This account changed. Ask Meridian for a fresh code.',409);
  return jump('signin?set=1','');
 }
 const u=await authenticateDeckPassword(store,email,pw);
 if(!u)return entry('Email or password not recognised. Check your details or use your setup code.',401);
 const sid=randomBytes(32).toString('hex');
 const sessionKey='sessions/'+hash(sid);
 const saved=await store.setJSON(sessionKey,{email,version:u.version,until:Date.now()+life*1000},{onlyIfNew:true});
 if(!saved.modified)return entry('We could not start your session. Try again.',503);
 // Validate the current assignment before releasing any session to the browser.
 let approved=false;
 try{
  const response=await send(backend+'/_meridian/api/access?path=%2F',{headers:{'x-meridian-session':sid,origin:root},redirect:'error',signal:AbortSignal.timeout(12000)});
  if(response.status===401||response.status===403)return entry('This account has no active workspace. Contact Meridian to request access.',403);
  if(!response.ok||(await response.json())?.ok!==true)return entry('Access could not be verified. Please try again.',503);
  if(token)await store.delete('sessions/'+hash(token));
  const result=jump('',sid);
  if(view)result.headers.set('location','/demo/fyp/?view='+view);
  approved=true;
  return result;
 }finally{
  if(!approved)await store.delete(sessionKey);
 }
}
