// Integration harness: fresh real mongod, Express, Uvicorn and Vite on loopback.
// Never uses your application database or .env credentials.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const root = new URL('../',import.meta.url);
const backendRequire = createRequire(new URL('backend/package.json',root));
const { MongoMemoryReplSet } = backendRequire('mongodb-memory-server-core');
const path = (s) => fileURLToPath(new URL(s,root));
async function port() {
  const s=createServer(); s.listen(0,'127.0.0.1'); await once(s,'listening');
  const n=s.address().port; await new Promise(resolve => s.close(resolve)); return n;
}
async function ready(url, accept, children) {
  for (let i=0;i<90;i++) {
    const failed=children.find(c=>c.exitCode!==null || c.signalCode!==null || c.launchError);
    if(failed) throw new Error(`Service exited before readiness: ${failed.label}`);
    try {
      const r=await fetch(url,{signal:AbortSignal.timeout(2000)});
      if(r.ok && await accept(r)) return;
    } catch { /* starting */ }
    await delay(350);
  }
  throw new Error(`Readiness timeout: ${new URL(url).pathname}`);
}
export async function withStack(run,{ai=true}={}) {
  const children=[]; let rs;
  const bp=await port(), ap=await port(), fp=await port();
  const api=`http://127.0.0.1:${bp}`, aiUrl=`http://127.0.0.1:${ap}`, web=`http://127.0.0.1:${fp}`;
  try {
    rs=await MongoMemoryReplSet.create({instanceOpts:[{launchTimeout:60_000}],binary:{version:process.env.MONGOMS_VERSION||'7.0.24'},replSet:{count:1,name:'rs0',storageEngine:'wiredTiger'}});
    const env={...process.env,NODE_ENV:'test',WEATHER_INGEST_ENABLED:'false',OPENAQ_API_KEY:'',MONGO_MODE:'local',MONGO_DB_NAME:'zylo_ephemeral',MONGO_URI:rs.getUri('zylo_ephemeral'),BIND_HOST:'127.0.0.1',PORT:String(bp),JWT_SECRET:randomBytes(48).toString('hex'),AI_INTERNAL_KEY:randomBytes(48).toString('hex'),AI_URL:aiUrl,CORS_ORIGINS:web,API_PROXY_TARGET:api,PYTHONUNBUFFERED:'1'};
    function start(label,cwd,cmd,args) {
      const p=spawn(cmd,args,{cwd:path(cwd),env,stdio:['ignore','pipe','pipe'],windowsHide:true});
      p.label=label;p.log='';p.on('error',e=>{p.launchError=e;});
      for(const stream of [p.stdout,p.stderr]) stream.on('data',d=>{p.log=(p.log+d).slice(-1500);});
      children.push(p);return p;
    }
    if(ai) start('ai','ai/',process.env.PYTHON || (process.platform==='win32'?'python':'python3'),['-m','uvicorn','app.main:app','--host','127.0.0.1','--port',String(ap)]);
    start('backend','backend/',process.execPath,['src/server.js']);
    start('frontend','frontend/',process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(fp),'--strictPort']);
    const checks=[['MongoDB + API',api+'/api/v1/health',async r=>(await r.json()).data.status==='ready'],['Vite', web+'/healthz',async r=>(await r.text()).trim()==='ready'],['Frontend proxy to API',web+'/api/v1/health',async r=>(await r.json()).data.status==='ready']];
    if(ai) checks.push(['FastAPI',aiUrl+'/health',async r=>(await r.json()).status==='ok']);
    for(const [name,url,check] of checks) {await ready(url,check,children);console.log(`${name}: 200 and readiness assertion passed`);}
    return await run({api,web,aiUrl,env});
  } catch(e) {
    for(const p of children) if(p.launchError || p.exitCode!==null) console.error(`${p.label}:`,p.launchError?.code||p.exitCode,p.log);
    throw e;
  } finally {
    const alive=children.filter(p=>p.pid && p.exitCode===null && p.signalCode===null);
    const waits=alive.map(p=>once(p,'exit').catch(()=>{})); alive.forEach(p=>p.kill('SIGTERM'));
    const stopper=setTimeout(()=>alive.forEach(p=>{if(p.exitCode===null && p.signalCode===null)p.kill('SIGKILL');}),4500); stopper.unref();
    await Promise.all(waits);clearTimeout(stopper);if(rs) await rs.stop();
  }
}
