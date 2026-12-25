import {createHash,randomBytes} from 'node:crypto';
const destinations=Object.freeze({royalty:'https://royaltyprepbahamas.com',fyp:'https://fyp-builders-mall-demo.rinaristcyr3.chatgpt.site'});
const views={royalty:['office','admissions','staff','enquiries','launch','accounts','payments','security','service'],fyp:['overview','conversations','calls','catalogue','assistant','settings','deliveries','notifications','connections','guide']};
const headers={'cache-control':'private, no-store','netlify-cdn-cache-control':'no-store','referrer-policy':'origin','x-content-type-options':'nosniff','x-frame-options':'DENY','x-robots-tag':'noindex'};
const founders=['rinari@meridian-aisolutions.com','zion@meridian-aisolutions.com'];
const digest=x=>createHash('sha256').update(x).digest('hex');
const fresh=()=>randomBytes(32).toString('hex');
const valid=x=>/^[a-f0-9]{64}$/.test(x||'');
const reply=(v,status=200)=>Response.json(v,{status,headers});
const deny=()=>reply({ok:false},403);
async function active(store,parent){
 if(!valid(parent))return null;
 const session=await store.get('sessions/'+parent,{type:'json'});
 if(!session||!founders.includes(session.email)||!(session.until>Date.now()))return null;
 const account=await store.get('accounts/'+digest(session.email),{type:'json'});
 if(!account?.version||account.version!==session.version)return null;
 return {email:session.email,until:session.until};
}
export async function launch(req,store,token,site){
 if(req.method!=='POST'||req.headers.get('origin')!=='https://meridian-aisolutions.com'||!Object.hasOwn(destinations,site)||!valid(token))return deny();
 if(!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')||Number(req.headers.get('content-length'))>200)return deny();
 const raw=await req.text();if(raw.length>200)return deny();
 const view=new URLSearchParams(raw).get('view');
 if(!views[site].includes(view))return deny();
 const parent=digest(token),session=await active(store,parent);
 if(!session)return deny();
 if(site==='fyp'&&req.headers.get('x-meridian-frame')!=='1'){
  const path='/demo/fyp/'+(view==='overview'?'':'?view='+view)+'#deck';
  return new Response(null,{status:303,headers:{...headers,location:path}});
 }
 const code=fresh(),nonce=fresh(),target=destinations[site];
 const written=await store.setJSON('handoff/'+digest(code),{site,view,parent,until:Math.min(session.until,Date.now()+60000)},{onlyIfNew:true});
 if(!written.modified)return deny();
 if(site==='fyp')return reply({code});
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meridian Deck</title><style>body{background:#092939;color:white;font:18px system-ui;padding:12vh 8vw}button{background:#ffcb65;color:#092939;border:0;border-radius:.6rem;padding:.9rem 1.25rem;font:inherit}a{color:#87d8c6}</style></head><body><main><h1>Opening '+(site==='royalty'?'Royalty':'FYP')+'…</h1><form method="post" action="'+target+'/api/deck"><input type="hidden" name="code" value="'+code+'"><button>Continue</button></form><p><a href="/deck/">Back to Meridian Deck</a></p></main><script nonce="'+nonce+'">document.forms[0].submit()</script></body></html>';
 return new Response(html,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; form-action "+target+"; script-src 'nonce-"+nonce+"'" }});
}
// Both the one-use handoff and the delegated session are bound to their client.
// Only the parent session digest is stored. A child token cannot open Deck.
export async function service(req,store){
 if(req.method!=='POST'||req.headers.has('origin'))return deny();
 const site=req.headers.get('x-deck-client'),code=req.headers.get('x-deck-code'),token=req.headers.get('x-deck-token');
 if(!Object.hasOwn(destinations,site)||!!token===!!code||!valid(token||code))return deny();
 const key=(code?'handoff/':'delegates/')+digest(token||code);
 const grant=await store.getWithMetadata(key,{type:'json'}),v=grant?.data;
 if(!v||v.site!==site||!(v.until>Date.now())||!valid(v.parent))return deny();
 const user=await active(store,v.parent);
 if(!user)return deny();
 if(token)return reply({ok:true,site,email:user.email});
 if(!grant.etag||!(await store.setJSON(key,{consumed:true},{onlyIfMatch:grant.etag})).modified)return deny();
 const session=fresh();
 if(!(await store.setJSON('delegates/'+digest(session),{site,parent:v.parent,until:user.until},{onlyIfNew:true})).modified)return deny();
 return reply({ok:true,email:user.email,site,token:session,view:v.view,maxAge:Math.max(1,Math.floor((user.until-Date.now())/1000))});
}
