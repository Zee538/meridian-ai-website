import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';
import {handle} from './lib/deck-gateway.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='https://meridian-aisolutions.com';
const workspace='https://meridian-workspace.rinaristcyr3.chatgpt.site';
const hash=value=>createHash('sha256').update(value).digest('hex');
const fresh=()=>randomBytes(32).toString('hex');
const forbidden=/sign(?:in|out)-with-chatgpt|(?:sign\s*in|log\s*in|continue)\s+(?:to|with|using)\s+(?:openai|chatgpt)|auth\.openai\.com|chatgpt\.com\/auth/i;
function checkPages(dir){
 for(const entry of readdirSync(dir,{withFileTypes:true})){
  if(entry.name.startsWith('.')||['node_modules','netlify','dist'].includes(entry.name))continue;
  const file=join(dir,entry.name);
  if(entry.isDirectory())checkPages(file);
  if(entry.isFile()&&/\.(?:html|m?js)$/i.test(file))assert.doesNotMatch(readFileSync(file,'utf8'),forbidden,file);
 }
}
export async function checkDeckAccess(){
 checkPages(root);
 const page=readFileSync(join(root,'demo/fyp/index.html'),'utf8');
 const wrapper=readFileSync(join(root,'js/fyp-launch.js'),'utf8');
 new Script(wrapper);
 assert.match(page,/src="\/js\/fyp-launch.js" defer/);
 assert.doesNotMatch(page,/'unsafe-inline'/);
 assert.match(wrapper,/fetch\('\/deck\/launch\/fyp'/);
 assert.match(wrapper,/input.name = 'portal_code'/);
 assert.doesNotMatch(wrapper,/\/deck\/open\/fyp|staff\s*=|portal_code=|\.searchParams\.set\(['"](?:code|token|portal_code)/);
 const data=new Map(),user='client@example.test',sid=fresh(),version=fresh();
 const seed=async (key,value)=>data.set(key,{data:value,etag:fresh()});
 const store={
  get:async key=>data.get(key)?.data,getWithMetadata:async key=>data.get(key),
  delete:async key=>data.delete(key),
  setJSON:async(key,value,options)=>{
   if(options?.onlyIfMatch&&data.get(key)?.etag!==options.onlyIfMatch)return {modified:false};
   await seed(key,value);return {modified:true};
  }
 };
 await seed('accounts/'+hash(user),{id:crypto.randomUUID(),version});
 await seed('sessions/'+hash(sid),{email:user,version,until:Date.now()+60000});
 let enabled=true,calls=0,last=false;
 const code=fresh();
 const send=async (url,init)=>{
  calls++;
  const target=new URL(url);
  assert.equal(target.origin,workspace);
  assert.equal(init.redirect,'manual');
  assert.equal(init.headers['x-meridian-session'],sid);
  assert(!init.headers.cookie);
  if(target.pathname==='/_meridian/access')return new Response(null,{status:303,headers:{location:'/access?result=revoked',...(last?{'x-meridian-end-sessions':'1'}:{})}});
  if(!enabled)return Response.json({ok:false},{status:403});
  if(target.pathname==='/_meridian/api/access')return Response.json({ok:true});
  if(target.pathname==='/_meridian/launch/fyp'){
   assert.equal(init.method,'POST');
   assert.equal(init.headers.origin,origin);
   assert.equal(init.body,'view=callback');
   if(init.headers.accept==='application/json')return Response.json({portal_code:code,ignore:'omitted'});
   return new Response('<script src="/access-guard.js"></script><link href="/workspace.css"><a href="/clients/fyp">Deck</a>',{headers:{'content-type':'text/html','content-security-policy':"script-src 'self'"}});
  }
  throw Error('Unexpected destination');
 };
 const cookie='__Host-meridian_deck='+sid;
 let count=0;
 async function request(path,status,{body,headers={},session=true,dispatch=send}={}){
  const r=await handle(new Request(origin+'/deck'+path,{method:body?'POST':'GET',headers:{...(session?{cookie}:{}),...(body?{origin,'content-type':'application/x-www-form-urlencoded'}:{}),...headers},body}),store,'test',dispatch);
  assert.equal(r.status,status,path);
  assert.match(r.headers.get('cache-control')||'',/no-store/);
  count++;return r;
 }
 const frame={body:'view=callback',headers:{'x-meridian-frame':'1'}};
 for(const page of ['/signin','/request','/activate'])assert.doesNotMatch(await (await request(page,200)).text(),forbidden);
 assert.match(await (await request('/signin?fyp=callback',200)).text(),/action="\/deck\/signin\?fyp=callback"/);
 assert.doesNotMatch(await (await request('/signin?fyp=https://untrusted.invalid',200)).text(),/untrusted\.invalid/);
 await request('/api/access',401,{session:false});
 await request('/api/access',401,{headers:{cookie:cookie+'; '+cookie}});
 await request('/launch/fyp',401,{...frame,session:false});
 await request('/launch/fyp',403,{body:frame.body,headers:{origin:'https://untrusted.invalid'}});
 await request('/launch/fyp',405);
 await request('/_identity',403,{body:'test',headers:{'x-meridian-session':sid}});
 await request('/_service',403,{body:'test',headers:{'x-deck-client':'fyp','x-deck-token':sid}});
 assert.equal(calls,0);
 assert.deepEqual(await (await request('/launch/fyp',200,frame)).json(),{portal_code:code});
 const form=await request('/launch/fyp',200,{body:frame.body});
 assert.equal(form.headers.get('referrer-policy'),'strict-origin');
 assert.equal(form.headers.get('content-security-policy'),"script-src 'self'");
 const content=await form.text();
 for(const url of ['access-guard.js','workspace.css','clients/fyp'])assert(content.includes('"/deck/'+url+'"'));
 await request('/api/access?path=%2Fclients%2Ffyp',200);
 enabled=false;
 await request('/api/access?path=%2Fclients%2Ffyp',403);
 await request('/launch/fyp',403,frame);
 await request('/open/fyp',403,frame);
 const revoke={body:'operation=revoke&tenant=fyp&email='+encodeURIComponent(user)};
 await request('/access',303,revoke);
 assert.equal((await store.get('accounts/'+hash(user))).version,version);
 last=true;
 const revoked=await request('/access',303,revoke);
 assert.equal(revoked.headers.has('x-meridian-end-sessions'),false);
 assert.notEqual((await store.get('accounts/'+hash(user))).version,version);
 const identity=()=>handle(new Request(origin+'/deck/_identity',{method:'POST',headers:{'x-meridian-session':sid}}),store,'test',send);
 assert.equal((await identity()).status,401);
 await request('/logout',405);
 await request('/logout',303,{body:'logout=1'});
 assert.equal(data.has('sessions/'+hash(sid)),false);
 console.log(count+' gateway checks passed, including client entry, revocation, session expiry and provider-free sign-in.');
}
