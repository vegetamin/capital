(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.AliceTicket=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const round=n=>Math.round(Number(n)||0);
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,Number(v)||0));

  // 标的类别识别：基于用户真实持仓的 symbol / name
  const CLASSIFY=[
    {id:'csi300',name:'沪深300ETF',weight:0.60,kind:'equity',re:/(510300|159919|159300|510310|159633|沪深\s*300|300\s*etf)/i},
    {id:'gold',name:'黄金ETF',weight:0.25,kind:'gold',re:/(518880|159934|159937|518800|黄金|gold)/i},
    {id:'otherEquity',name:'其他权益/行业ETF',weight:0.15,kind:'equity',re:/(etf|指数|股票|权益|沪深|中证|创业板|科创|红利|消费|医药|科技|军工|证券)/i}
  ];
  function classify(h){
    const s=String((h.symbol||'')+' '+(h.name||''));
    for(const c of CLASSIFY)if(c.re.test(s))return c;
    return {id:'other',name:String(h.name||h.symbol||'其他持仓'),weight:0,kind:'equity',re:null};
  }
  function holdingValue(h){
    const unit=h.priceUnit??((Number(h.priceCents)||0)*100);
    return round((Number(h.qty)||0)*(Number(unit)||0)/((Number(h.scale)||1)*100));
  }
  function priceUnit(h){const u=Number(h.priceUnit);if(Number.isFinite(u)&&u>0)return u;const c=Number(h.priceCents);return Number.isFinite(c)&&c>0?c*100:null}
  function priceFresh(h,now,days=7){if(!h.priceDate)return false;const t=new Date(String(h.priceDate)+'T00:00:00').getTime();return Number.isFinite(t)&&(now.getTime()-t)<=days*86400000}

  // 市场态势对本轮投入的调节：权益与黄金分别打折， defensive 更保守
  const PACE={
    constructive:{equity:1.00,gold:1.00,label:'按计划执行',tone:'ok'},
    mixed:{equity:0.70,gold:1.00,label:'小步分批',tone:'mid'},
    defensive:{equity:0.40,gold:0.80,label:'谨慎分批',tone:'warn'},
    insufficient:{equity:0,gold:0,label:'等待数据',tone:'wait'}
  };

  function build(state,{allocation,assessment,now=new Date()}={}){
    state=state||{};
    const a=allocation||{},m=assessment||{};
    const regime=m.regime||'insufficient';
    const pace=PACE[regime]||PACE.insufficient;
    const batches=clamp(m.overlay?.batches||1,1,6);

    // 硬约束：市场证据不足 → 不给任何具体金额，回退"证据不足"
    if(regime==='insufficient')return {status:'wait',regime,pace:pace.label,tone:'wait',batches,budgetCents:0,rows:[],note:'市场证据不足，本轮不给出具体买入金额；先补齐或更新数据源。'};

    const total=Number(a.total)||0;
    const targetInvestPct=clamp(a.policy?.targets?.investment??50,0,100);
    const investTarget=round(total*targetInvestPct/100);
    const investNow=Number(a.amounts?.investment)||0;
    const confirmed=a.policy?.confirmed===true;
    const status=a.status||'blocked';
    const configurable=Math.max(0,round(a.configurableCents||0));

    // 按真实持仓归类的当前市值
    const holdings=(state.holdings||[]).filter(h=>classify(h).weight>0||/etf|指数|股票|黄金/i.test(String((h.symbol||'')+' '+(h.name||''))));
    const byClass={};
    holdings.forEach(h=>{const c=classify(h);const v=holdingValue(h);const key=c.id;if(!byClass[key])byClass[key]={cls:c,valueCents:0,units:new Set(),prices:[]};byClass[key].valueCents+=v;if(h.symbol)byClass[key].units.add(h.symbol);const p=priceUnit(h);if(p)byClass[key].prices.push({p,fresh:priceFresh(h,now)});});

    // 篮子：优先用用户真实持有的类别；没有持仓则用默认篮子（沪深300ETF+黄金ETF）
    let classes;
    const ids=Object.keys(byClass);
    if(ids.length){
      const sumW=ids.reduce((n,id)=>n+(byClass[id].cls.weight||0.15),0)||1;
      classes=ids.map(id=>{const e=byClass[id];return {...e,share:clamp((e.cls.weight||0.15)/sumW,0,1)};});
    }else{
      classes=CLASSIFY.filter(c=>c.weight>0).map(c=>({cls:c,valueCents:0,units:new Set([c.id==='csi300'?'510300':c.id==='gold'?'518880':'—']),prices:[],share:c.weight}));
    }
    const shareSum=classes.reduce((n,x)=>n+x.share,0)||1;
    classes.forEach(x=>x.share=x.share/shareSum);

    // 每类补足到目标篮子的缺口
    let gapSum=0;
    classes.forEach(x=>{
      const tgt=round(investTarget*x.share);
      x.targetCents=tgt;
      x.currentCents=x.valueCents;
      x.gapCents=Math.max(0,tgt-x.valueCents);
      gapSum+=x.gapCents;
    });

    // 本轮可投 = min(可配置资金, 缺口合计)；不放大风险预算
    const budgetCents=Math.min(configurable,gapSum);
    const actionable=(status==='allocate'||status==='stable')&&confirmed&&budgetCents>0;

    const rows=classes.map(x=>{
      const factor=x.cls.kind==='gold'?pace.gold:pace.equity;
      const raw=gapSum?budgetCents*(x.gapCents/gapSum):0;
      const suggested=Math.max(0,round(raw*factor));
      const perBatch=round(suggested/batches);
      const freshPrice=(x.prices||[]).find(p=>p.fresh);
      const anyPrice=(x.prices||[])[0];
      const p=freshPrice?freshPrice.p:anyPrice?anyPrice.p:null;
      let units='按下单价换算';
      let priceNote='金额已测算·份额按下单价换算';
      if(perBatch>0&&p){
        // perBatch 与 p 同为“分”：perBatch/p = 可买份数；ETF 按 100 份/手取整
        const shares=Math.floor(Math.floor(perBatch/p)/100)*100;
        units=shares>0?String(shares):'不足1手';
        priceNote=freshPrice?'按最近价测算·下单前复核':'按持仓估值价测算·下单前复核';
      }
      return {
        id:x.cls.id,name:x.cls.name,kind:x.cls.kind,
        symbols:[...x.units].join('/'),
        currentCents:x.currentCents,targetCents:x.targetCents,gapCents:x.gapCents,
        suggestedCents:actionable?suggested:0,
        perBatchCents:actionable?perBatch:0,
        price:p,
        priceNote:priceNote,
        amountLocked:true,
        units,
        gapShare:gapSum?Math.round(x.gapCents/gapSum*100):0,
        marketFactor:Math.round(factor*100),
        reason:'这类资产占当前配置缺口的 '+(gapSum?Math.round(x.gapCents/gapSum*100):0)+'%；当前市场判断为“'+pace.label+'”，因此先按 '+Math.round(factor*100)+'% 的节奏折算，再拆成 '+batches+' 批。'
      };
    });
    const totalSuggested=rows.reduce((n,r)=>n+r.suggestedCents,0);
    const perBatchTotal=rows.reduce((n,r)=>n+r.perBatchCents,0);

    // 说明与阻断
    let note='';
    if(!confirmed)note='目标配置仍是草案，以下为测算口径、尚未生效；确认目标配置后自动转为可执行的本期建议。';
    else if(status==='protect')note='灵活资金尚未盖住现金底线与已承诺用途，本轮不新增买入；先补安全垫。';
    else if(status==='blocked')note='账户仍有前置项未完成（'+((a.blockers||[]).length)+' 项），完成前不给出可执行金额。';
    else if(!budgetCents)note='当前没有可配置资金或投资资产已达目标，本轮不新增买入。';
    else note='金额只来自新增可配置资金，不卖出已有持仓；分 '+batches+' 批执行，长期目标配置不变。';

    return {
      status:actionable?'ready':(status==='blocked'||!confirmed?'measure':'hold'),
      regime,pace:pace.label,tone:pace.tone,batches,
      budgetCents,perBatchTotal,totalSuggested,
      rows,note,
      amountLocked:true,
      amountNote:'本批金额已经按账户缺口、现金边界和市场节奏确定；份额按最近估值价或下单实时价换算，不因价格未知而否定金额。',
      confirmed,investTarget,investNow,
      decisionBasis:{holdings:true,cashBoundary:true,market:true,ai:false,marketRegime:regime,marketPace:pace.label}
    };
  }
  return {build,CLASSIFY,PACE,classify,holdingValue};
});
