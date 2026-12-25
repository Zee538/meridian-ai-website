import {getStore} from '@netlify/blobs';
import {handle} from '../lib/deck-gateway.mjs';
export const config={path:['/deck','/deck/*'],preferStatic:false};
export default async function deck(req,ctx){
 try {
  const store=getStore({name:'meridian-deck-logins',consistency:'strong'});
  return await handle(req,store,ctx.ip||'unknown');
 } catch {
  return new Response('Meridian Deck could not complete that request. Please try again shortly.',{status:503,headers:{'cache-control':'private, no-store','content-type':'text/plain; charset=utf-8'}});
 }
}
