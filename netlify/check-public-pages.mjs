import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {checkFiles} from './check-client-copy.mjs';
import {checkDeckAccess} from './check-deck-access.mjs';

const source=fileURLToPath(new URL('../',import.meta.url));
const root=join(source,'dist');
for(const path of ['netlify','netlify.toml','package.json','.git','.gitignore']){
  assert.equal(existsSync(join(root,path)),false,'Private build or server file in publish output: '+path);
}
const read=name=>readFileSync(join(root,name),'utf8');
const publicDirs=['','services/','about/','contact/','work/','privacy/'];
const domain='https://meridian-aisolutions.com';
const pages=[...publicDirs.map(d=>d+'index.html'),'404.html','contact/thanks/index.html','admin/index.html','deck/index.html','demo/fyp/index.html'];
checkFiles([...pages,'js/contact-context.js'].map(p=>join(root,p)));
const sitemap=read('sitemap.xml');
const signIn=read('deck/index.html');
const analytics=read('admin/index.html');
assert.match(read('index.html'), /href="\/admin\/">Analytics admin<\/a>/);
assert.match(signIn, /href="\/admin\/">Analytics admin<\/a>/);
assert.match(analytics, /action="\/api\/admin\/login"/);
assert.match(analytics, /href="\/deck\/signin"/);
assert.doesNotMatch(analytics, /<(?:script|link)\b[^>]+(?:src|href)="https?:/i);
assert.match(read('_headers'), /\/admin\/\*[^]*?form-action 'self'[^]*?connect-src 'self'/);

assert.match(signIn,/href="\/css\/deck-access.css"/);
assert.doesNotMatch(signIn,/<style[ >]/);
for (const file of ['css/deck-access.css','assets/fonts/dm-sans-latin.woff2','assets/fonts/space-grotesk-latin.woff2']){
  assert.ok(existsSync(join(root,file)),file);
}
const links=new Set();
for(const path of pages){
  const s=read(path);
  assert.equal((s.match(/<title>/g)||[]).length,1,path+' title');
  for(const [,data] of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(data);
  for (const [,href] of s.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)){
    if(href.startsWith('tel:'))assert.ok(['tel:+12428219725','tel:+12428229735'].includes(href),path+' phone');
    if(href.startsWith('mailto:'))assert.ok(href==='mailto:info@meridian-aisolutions.com'||(path==='privacy/index.html'&&href==='mailto:Zion@meridian-aisolutions.com'),path+' email');
    const u=new URL(href,domain+'/'+path);
    if(u.origin!==domain) continue;
    assert.ok(!['/demo','/demo/','/demo/index.html'].includes(u.pathname),'Retired demo link on '+path);
    if(!path.startsWith('demo/')) assert.ok(!u.pathname.startsWith('/demo/'),'Client demo linked from '+path);
    if(u.pathname.startsWith('/deck/'))continue;
    const target=u.pathname.slice(1)+(u.pathname.endsWith('/')?'index.html':'');
    assert.ok(existsSync(join(root,target)),path+' broken link '+href);
    if(u.hash)assert.ok(read(target).includes('id="'+u.hash.slice(1)+'"'),path+' missing section '+href);
    links.add(u.pathname+u.search+u.hash);
  }
}
for(const dir of publicDirs){
  const canonical=domain+'/'+dir;
  const s=read(dir+'index.html');
  assert.ok(s.includes('rel="canonical" href="'+canonical+'"')&&sitemap.includes('<loc>'+canonical+'</loc>'),canonical);
  for(const contact of ['tel:+12428219725','tel:+12428229735','mailto:info@meridian-aisolutions.com'])assert.ok(s.includes(contact),dir+contact);
}
const services=read('services/index.html');
const faq=JSON.parse(services.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).mainEntity;
const visible=[...services.matchAll(/<details><summary>(.*?)<\/summary><p>(.*?)<\/p><\/details>/g)].map(([,q,a])=>[q,a]);
assert.ok(visible.length>=7);
assert.deepEqual(visible,faq.map(q=>[q.name,q.acceptedAnswer.text]),'Visible answers and search metadata must agree.');
for(const code of ['voice','email','messenger','workflow','website','portals']){
  assert.ok(links.has('/contact/?interest='+code),'Missing service link for '+code);
}
assert.ok(read('contact/index.html').includes('action="/contact/thanks/"'));
assert.ok(read('js/fyp-launch.js').includes("new URL('/demo/fyp/', location.origin)"));
await checkDeckAccess();
console.log(pages.length+' pages, '+links.size+' internal links, '+visible.length+' FAQs and service enquiry paths passed.');
