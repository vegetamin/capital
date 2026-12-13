/**
 * Alice OS2 — Market facts Worker (single file, Cloudflare free tier)
 * Secrets: ALICE_ACCESS_TOKEN (页面访问口令), GATEWAY_KEY (wbgw_ 网关密钥)
 * Var: ALLOWED_ORIGIN = https://vegetamin.github.io ; GATEWAY_URL 可选(默认固定)
 * KV binding: MARKET_KV  (key: market-facts.json)
 * 硬约束: key 仅在 env; allow_paid 恒 false 不接受覆盖; 抓不到/freshness 低由数据契约保证回退。
 */
const GATEWAY_DEFAULT='https://planning-model-gateway.app.workbuddy.host/v1/chat/completions?sharecode=SHBD2ZHFA2';
const json=(o,s=200,extra={})=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra}});
function cors(req,env){
  const origin=req.headers.get('Origin')||'';
  const allow=String(env.ALLOWED_ORIGIN||'').replace(/\/$/,'');
  return {'Access-Control-Allow-Origin':origin&&origin===allow?origin:'null','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Vary':'Origin','Cache-Control':'no-store'};
}
function originOk(req,env){const o=req.headers.get('Origin')||'';const a=String(env.ALLOWED_ORIGIN||'').replace(/\/$/,'');return !o||o===a;}
function authOk(req,env){const t=(req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'').trim();return Boolean(env.ALICE_ACCESS_TOKEN)&&t===env.ALICE_ACCESS_TOKEN;}
export default {
  async fetch(req,env){
    const C=cors(req,env);const u=new URL(req.url);const p=u.pathname;
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers:C});
    if(!originOk(req,env))return json({error:'Origin 不被允许'},403,C);
    const isMarket=(p==='/market'||p==='/v1/market');
    const isChat=(p==='/v1/chat/completions');
    if(isMarket){
      if(!['GET','POST'].includes(req.method))return json({error:'Method not allowed'},405,C);
      if(!authOk(req,env))return json({error:'访问口令错误'},401,C);
      const stored=env.MARKET_KV?await env.MARKET_KV.get('market-facts.json'):null;
      if(!stored)return json({error:'市场事实尚未写入 KV',schema:'ALICE-MARKET-2',coverage:0,freshness:0,observations:[],events:[],errors:['KV 无数据']},200,C);
      try{return json(JSON.parse(stored),200,C)}catch{return json({error:'KV 内容不是合法 JSON'},502,C)}
    }
    if(isChat){
      if(req.method!=='POST')return json({error:'Method not allowed'},405,C);
      if(!env.GATEWAY_KEY)return json({error:'Worker 未配置 GATEWAY_KEY'},503,C);
      if(!authOk(req,env))return json({error:'访问口令错误'},401,C);
      let input;try{const raw=await req.text();if(raw.length>240000)return json({error:'请求过大'},413,C);input=JSON.parse(raw)}catch{return json({error:'JSON 格式有误'},400,C)}
      const messages=Array.isArray(input.messages)?input.messages.slice(0,40):[];
      if(!messages.length)return json({error:'messages 不能为空'},400,C);
      if(messages.some(m=>!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>85000))return json({error:'消息格式不合法'},400,C);
      // 固定转发: allow_paid 硬编码 false, 只透传白名单字段, key 仅进头
      const body={...(input.task_type!==undefined?{task_type:String(input.task_type).slice(0,80)}:{}),...(input.quality!==undefined?{quality:String(input.quality).slice(0,40)}:{}),allow_paid:false,model:String(input.model||'deepseek-v4-pro').slice(0,80),messages,...(Number.isFinite(Number(input.temperature))?{temperature:Math.max(0,Math.min(2,Number(input.temperature)))}:{})};
      const gw=String(env.GATEWAY_URL||GATEWAY_DEFAULT);
      try{
        const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),110000);let up;
        try{up=await fetch(gw,{method:'POST',headers:{'Content-Type':'application/json','x-wb-webapp-access-key':env.GATEWAY_KEY},body:JSON.stringify(body),signal:ctl.signal})}finally{clearTimeout(t)}
        if(!up.ok)return json({error:'模型网关返回 HTTP '+up.status},502,C);
        return new Response(await up.text(),{status:200,headers:{...C,'Content-Type':up.headers.get('content-type')||'application/json; charset=utf-8'}});
      }catch(e){return json({error:'模型网关请求异常：'+(e&&e.name==='AbortError'?'超时':'网络错误')},502,C)}
    }
    return json({error:'Not found',allowed:['GET /v1/market','POST /market','POST /v1/chat/completions']},404,C);
  }
};
