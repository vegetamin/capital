/* Alice OS2: 钱迹式年度统计。按年汇总收支、12个月趋势、分类占比，可下钻分类明细。
   口径：仅已入账(expense/income)，转账、内部转账、投资本金不计收支。只做本地聚合，不发网络。 */
'use strict';
var annualYear=null;                 // 当前查看年份；null=数据范围内最新年
var annualSelection={type:'',cat:''}; // 分类下钻状态
var ANNUAL_PALETTE=['#356B72','#D2A64B','#7466A8','#C86E5D','#809079','#4E7A9A','#B08D57','#7C8F82'];

function annualYears(){
  var set={};
  (typeof state==='undefined'?[]:state.transactions||[]).forEach(function(t){
    if(!t.date||t.status!=='posted')return;
    if(t.type!=='expense'&&t.type!=='income')return;
    set[String(t.date).slice(0,4)]=true;
  });
  return Object.keys(set).sort();
}
function annualResolveYear(){
  var ys=annualYears(),cur=String(typeof today==='function'?today():new Date().toISOString()).slice(0,4);
  if(annualYear&&ys.indexOf(annualYear)>=0)return annualYear;
  if(ys.indexOf(cur)>=0)return cur;
  return ys.length?ys[ys.length-1]:cur;
}
function annualSwitchYear(delta){
  var ys=annualYears();if(!ys.length)return;
  var i=ys.indexOf(annualResolveYear()),ni=Math.min(ys.length-1,Math.max(0,i+delta));
  annualYear=ys[ni];annualSelection={type:'',cat:''};render();
}
function annualSetYear(y){annualYear=String(y);annualSelection={type:'',cat:''};render()}
function annualPick(type,cat){annualSelection={type:type,cat:cat};render()}
function annualClear(){annualSelection={type:'',cat:''};render()}

function annualBuild(year){
  var months=[],m;
  for(m=1;m<=12;m++)months.push(year+'-'+String(m).padStart(2,'0'));
  var tx=(typeof state==='undefined'?[]:state.transactions||[]).filter(function(t){
    return t.status==='posted'&&t.date&&String(t.date).slice(0,4)===year&&(t.type==='expense'||t.type==='income');
  });
  var monthly=months.map(function(mo){
    var exp=0,inc=0;
    tx.forEach(function(t){
      if(String(t.date).slice(0,7)!==mo)return;
      if(t.type==='expense')exp+=transactionSpend(t);else inc+=transactionIncome(t);
    });
    return {month:mo,expense:exp,income:inc};
  });
  function catsOf(type){
    var c={};
    tx.forEach(function(t){
      if(t.type!==type)return;
      var v=type==='expense'?transactionSpend(t):transactionIncome(t);
      var k=t.category||'未分类';c[k]=(c[k]||0)+v;
    });
    var total=Object.keys(c).reduce(function(s,k){return s+c[k]},0);
    var rows=Object.keys(c).map(function(k,i){return {name:k,value:c[k],color:ANNUAL_PALETTE[i%ANNUAL_PALETTE.length]}})
      .sort(function(a,b){return b.value-a.value});
    return {total:total,rows:rows};
  }
  var totalExpense=monthly.reduce(function(s,x){return s+x.expense},0);
  var totalIncome=monthly.reduce(function(s,x){return s+x.income},0);
  return {year:year,monthly:monthly,expense:catsOf('expense'),income:catsOf('income'),
    totalExpense:totalExpense,totalIncome:totalIncome,balance:totalIncome-totalExpense,tx:tx};
}

function annualDonutBlock(title,type,block){
  var items=block.rows.map(function(r){return {id:encodeURIComponent(r.name),name:r.name,value:r.value,color:r.color}});
  var legend=items.map(function(it){
    return '<button type="button" class="annual-legend-row" onclick="annualPick(\''+type+'\',\''+encodeURIComponent(it.name).replace(/'/g,"%27")+'\')">'+
      '<i style="--asset-color:'+it.color+'"></i><span><b>'+esc(it.name)+' · '+assetPercent(it.value,block.total)+'</b><small>'+amt(it.value)+'</small></span><em>明细</em></button>';
  }).join('');
  var donut=block.total>0?assetDonut(items,block.total,type==='expense'?'支出':'收入',false):'<div class="empty">无'+title+'数据</div>';
  return '<section class="card annual-cat-card"><div class="annual-cat-head"><span class="caps">'+title+'</span><h3>共 '+amt(block.total)+'</h3></div>'+
    '<div class="annual-cat-body"><div class="annual-cat-visual">'+donut+'</div><div class="annual-cat-legend">'+legend+'</div></div></section>';
}

function annualTrend(data){
  var max=Math.max(1,...data.monthly.map(function(x){return Math.max(x.expense,x.income)}));
  return '<section class="card annual-trend"><div class="annual-trend-head"><span class="caps">MONTHLY</span><h2>月度收支趋势</h2><p>每月收入与支出对比；转账与投资本金不计入。</p></div>'+
    '<div class="annual-bars">'+data.monthly.map(function(x){
      var eh=x.expense/max*100,ih=x.income/max*100;
      return '<div class="annual-bar-col" title="'+x.month+' 支出'+yuan(x.expense)+' / 收入'+yuan(x.income)+'">'+
        '<div class="annual-bar-pair"><i class="annual-bar-income" style="height:'+ih+'%"></i><i class="annual-bar-expense" style="height:'+eh+'%"></i></div>'+
        '<span>'+Number(x.month.slice(5,7))+'月</span></div>';
    }).join('')+'</div>'+
    '<div class="annual-legend-key"><span><i class="k-expense"></i>支出</span><span><i class="k-income"></i>收入</span></div></section>';
}

function annualDrill(data,type,cat){
  var rows=data.tx.filter(function(t){return t.type===type&&(t.category||'未分类')===cat});
  var monthly=data.monthly.map(function(mo){
    var v=0;rows.forEach(function(t){if(String(t.date).slice(0,7)===mo.month)v+=(type==='expense'?transactionSpend(t):transactionIncome(t))});
    return {m:mo.month,v:v};
  });
  var max=Math.max(1,...monthly.map(function(x){return x.v}));
  var detail=table(['日期','分类','类型','金额','来源','备注'],rows.sort(function(a,b){return b.date.localeCompare(a.date)}).map(function(t){
    return '<tr><td>'+esc(t.date)+'</td><td>'+esc(t.category||'未分类')+'</td><td>'+(t.type==='expense'?'支出':'收入')+'</td><td>'+amt(type==='expense'?transactionSpend(t):transactionIncome(t))+'</td><td>'+esc(t.source||'手工')+'</td><td>'+esc(t.description||'')+'</td></tr>';
  }).join(''));
  return '<section class="card annual-drill"><div class="annual-drill-head"><button onclick="annualClear()">← 返回分类</button><h2>'+esc(cat)+'</h2><span class="tag">'+(type==='expense'?'支出':'收入')+' · '+data.year+'</span></div>'+
    '<div class="annual-drill-trend">'+monthly.map(function(x){
      return '<div class="row small" style="margin:7px 0"><span style="width:56px">'+Number(x.m.slice(5,7))+'月</span><div class="bar grow"><i style="width:'+(x.v/max*100)+'%"></i></div><span style="width:88px;text-align:right">'+yuan(x.v)+'</span></div>';
    }).join('')+'</div>'+detail+'</section>';
}

function annualStatsMarkup(){
  var ys=annualYears();
  if(!ys.length)return '<section class="card annual-empty"><span class="caps">ANNUAL REPORT</span><h2>暂无年度收支数据</h2><p>先在「现金流记录」登记或导入账本（支持钱迹 CSV），这里会按你所熟悉的钱迹方式生成年度统计。</p><button class="primary" onclick="navigate(\'settings\')">去导入账本</button></section>';
  var year=annualResolveYear(),data=annualBuild(year),i=ys.indexOf(year);
  var hasPrev=i>0,hasNext=i<ys.length-1;
  var switcher='<div class="annual-switch"><button onclick="annualSwitchYear(-1)" '+(hasPrev?'':'disabled')+'>‹</button>'+
    '<select onchange="annualSetYear(this.value)">'+ys.slice().reverse().map(function(y){return '<option value="'+y+'" '+(y===year?'selected':'')+'>'+y+' 年</option>'}).join('')+'</select>'+
    '<button onclick="annualSwitchYear(1)" '+(hasNext?'':'disabled')+'>›</button></div>';
  var kpis='<div class="grid annual-kpis">'+
    card('全年收入',amt(data.totalIncome),'已入账')+
    card('全年支出',amt(data.totalExpense),'不含转账/投资本金')+
    card('年度结余',amt(data.balance),data.balance>=0?'收大于支':'支大于收')+
    card('月均支出',amt(Math.round(data.totalExpense/12)),'按12个月摊算')+
    '</div>';
  var drill=(annualSelection.type&&annualSelection.cat)?annualDrill(data,annualSelection.type,decodeURIComponent(annualSelection.cat)):'';
  return '<section class="card annual-head"><div><span class="caps">ANNUAL REPORT · 钱迹式统计</span><h2>'+year+' 年度收支统计</h2><p>按年汇总、月度趋势、分类占比，点击分类可下钻明细。转账与内部转账不计入收支。</p></div>'+switcher+'</section>'+
    kpis+annualTrend(data)+
    (drill||'<div class="two annual-cats">'+annualDonutBlock('支出分类','expense',data.expense)+annualDonutBlock('收入分类','income',data.income)+'</div>')+
    '<p class="small annual-foot">口径：仅统计状态为已入账的收入/支出；资金来源为本地账本，未与银行对账。分类占比按全年累计金额计算。</p>';
}
