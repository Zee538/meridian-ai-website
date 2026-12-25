import {createHash, randomBytes, randomUUID, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {readCookie} from './auth.mjs';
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
 if(!/^[a-f0-9]{64}$/.test(sid||''))return null;
 const auth=await store.get('sessions/'+hash(sid),{type:'json'});
 if(!auth||auth.until<=Date.now())return null;
 const u=await store.get('accounts/'+hash(auth.email),{type:'json'});
 if(!u||u.version!==auth.version)return null;
 return {ok:true,id:u.id,email:auth.email};
}
function upstream(path,data,send){
 return send(backend+'/_accounts/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(22000)});
}
async function proxy(path,url,request,token,body,send){
 if(path.length>180||!/^\/[a-z0-9.\/-]*$/.test(path)||path.includes('..')||path.includes('//'))return fail();
 const h={'x-meridian-session':token,origin:root,'content-type':request.headers.get('content-type')||'text/plain'};
 const resp=await send(backend+'/_meridian'+path+url.search,{method:request.method,headers:h,body,redirect:'manual',signal:AbortSignal.timeout(30000)});
 if(resp.status===401)return path==='/api/ledger'?fail(401):jump('signin','');
 if(resp.status===303){
  const loc=resp.headers.get('location');
  return /^\/(?!\/)/.test(loc||'')?jump(loc.slice(1)):fail();
 }
 const headers=new Headers(security);
 for(const field of ['content-type','content-security-policy','content-disposition'])if(resp.headers.get(field))headers.set(field,resp.headers.get(field));
 let payload=resp.body;
 if((resp.headers.get('content-type')||'').includes('text/html')){
  payload=(await resp.text()).replaceAll('/signout-with-chatgpt?return_to=%2F','/logout').replaceAll('/signin-with-chatgpt?return_to=%2F','/signin').replace(/\b(href|action|src)="\/(?!\/)/g,'$1="/deck/');
 }
 return new Response(payload,{status:resp.status,headers});
}
export async function handle(req,store,ip,send=fetch){
 const url=new URL(req.url),method=req.method;
 if(url.origin!==root||(url.pathname!=='/deck'&&!url.pathname.startsWith('/deck/')))return fail();
 const page=url.pathname.slice(5).replace(/\/$/,'')||'/';
 if(!['GET','POST'].includes(method))return fail(405);
 if(page==='/_identity'){
  if(method!=='POST')return fail(405);
  const account=await check(store,req.headers.get('x-meridian-session'));
  return account?json(account):fail(401);
 }
 if(page==='/_service')return service(req,store);
 const token=readCookie(req,sessionName);
 if(page.startsWith('/open/'))return launch(req,store,token,page.slice(6));
 if(method==='POST'&&req.headers.get('origin')!==root)return fail();
 if(page==='/logout'){
  if(/^[a-f0-9]{64}$/.test(token||''))await store.delete('sessions/'+hash(token));
  return jump('signin','');
 }
 let raw;
 if(method==='POST'){
  if(Number(req.headers.get('content-length'))>800000)return fail(413);
  raw=await req.text();if(raw.length>800000)return fail(413);
 }
 const gate=['/signin','/request','/activate'].includes(page);
 if(!gate){
  if(!/^[a-f0-9]{64}$/.test(token||''))return page==='/api/ledger'?fail(401):page==='/'?screen('signin'):jump('signin');
  const resp=await proxy(page,url,req,token,raw,send);
  return resp;
 }
 const kind=page.slice(1);
 if(method==='GET')return screen(kind,url.searchParams.get('set')==='1'?'Your password is ready. Sign in below.':'');
 if(raw.length>1800||!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return fail(415);
 const f=new URLSearchParams(raw),email=(f.get('email')||'').toLowerCase().trim();
 if(!emailOK(email)||f.get('fax'))return screen(kind,'Check your email address.',400);
 if(!await take(store,'ip|'+kind+'|'+ip,kind==='request'?6:22)||!await take(store,'account|'+kind+'|'+email,kind==='request'?3:9))return screen(kind,'Please wait 15 minutes before trying again.',429);
 if(kind==='request'){
  const name=(f.get('name')||'').trim(),company=(f.get('company')||'').trim();
  if(!name||!company||name.length>80||company.length>90||/[<>\u0000-\u001f]/.test(name+company))return screen('request','Please check your name and company.',400);
  const r=await upstream('request',{email,name,company},send);
  return r.ok&&(await r.json()).ok===true?screen('requested'):screen(kind,'Your request could not be confirmed. Please try again later.',503);
 }
 const pw=f.get('password')||'';
 if(pw.length>128||!pw)return screen(kind,'Please enter your password.',400);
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
 const u=await store.get(key,{type:'json'});
 const actual=await derive(pw,u?.salt||randomBytes(24).toString('hex'));
 if(!u||!timingSafeEqual(actual,Buffer.from(u.verifier,'hex')))return screen(kind,'Email or password not recognised. Check your details or use your setup code.',401);
 const sid=randomBytes(32).toString('hex');
 await store.setJSON('sessions/'+hash(sid),{email,version:u.version,until:Date.now()+life*1000});
 return jump('',sid);
}
