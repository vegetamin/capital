/* Alice OS2: 融合页 —— 配置与市场 / 现金流与消费。复用现有页面函数，零重写业务逻辑。 */
'use strict';
var fusionTabMemory={ma:'allocation',cf:'consumption'};
function fusionSwitch(prefix,active,keys){
  fusionTabMemory[prefix]=active;
  keys.forEach(function(k){var el=document.getElementById('fusion-'+prefix+'-'+k);if(el)el.classList.toggle('hidden',k!==active)});
  document.querySelectorAll('#fusion-tabs-'+prefix+' button').forEach(function(b){b.classList.toggle('active',b.dataset.v===active)});
}
function fusionTabs(prefix,items,active){
  return '<div class="tabs fusion-tabs" id="fusion-tabs-'+prefix+'">'+items.map(function(it){
    return '<button type="button" data-v="'+it[0]+'" class="'+(it[0]===active?'active':'')+'" onclick="fusionSwitch(\''+prefix+'\',\''+it[0]+'\',['+items.map(function(x){return '\''+x[0]+'\''}).join(',')+'])">'+it[1]+'</button>';
  }).join('')+'</div>';
}
function fusionChatSuggestions(kind){
  var list=kind==='consumption'
    ? [['为什么这个分类占比上升？','为什么这个消费大类占比上升？请用同一年份的逐月数据解释，并指出数据不足。'],['下个月怎么安排？','按当前消费结构和现金底线，下个月消费上限和新增资金投入应该怎么安排？给具体金额。']]
    : [['为什么买这两个？','为什么本期清单是这两个标的？请结合当前配置差距和现金边界解释，金额标注测算。'],['先不买会怎样？','如果这一批暂不执行，主要风险和机会成本是什么？不要编造摘要外数据。']];
  return '<div class="fusion-chat-suggestions">'+list.map(function(x){return '<button type="button" onclick="fusionChatAsk(\''+kind+'\',\''+x[1]+'\')">'+x[0]+'</button>'}).join('')+'</div>';
}
function fusionAIUI(kind,title,desc,btnLabel){
  var hasChat=(typeof fusionChatMarkup==='function')&&(typeof fusionChatHasMessages==='function')&&fusionChatHasMessages(kind);
  var chat=(typeof fusionChatMarkup==='function')?fusionChatMarkup(kind):'';
  return '<section class="card fusion-ai-card"><div class="fusion-ai-head"><div><span class="caps">AI 解读 · 可追问 · 仅汇总口径</span><h2>'+title+'</h2><p>'+desc+'</p></div><button class="primary" onclick="fusionAI(\''+kind+'\',this)">'+btnLabel+'</button></div>'+
    '<div id="fusionAIStatus-'+kind+'" class="fusion-ai-status">尚未分析。点击按钮，将本地汇总摘要发送给已配置的模型网关；生成后可继续追问。</div>'+
    '<div id="fusionAIResult-'+kind+'">'+chat+'</div>'+
    '<div id="fusionChatComposer-'+kind+'" class="fusion-chat-composer '+(hasChat?'':'hidden')+'">'+
      fusionChatSuggestions(kind)+
      '<textarea id="fusionChatInput-'+kind+'" rows="3" maxlength="12000" placeholder="请先生成解读，再追问" oninput="fusionChatDraft(\''+kind+'\',this)" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();fusionChatSend(\''+kind+'\',this)}"></textarea>'+
      '<div class="fusion-chat-actions"><button type="button" onclick="fusionChatReset(\''+kind+'\')">清空对话</button><button type="button" class="primary" onclick="fusionChatSend(\''+kind+'\',this)">发送追问</button></div>'+
      '<p class="small">Enter 发送，Shift+Enter 换行（Ctrl+Enter 也可发送）。追问复用同一份汇总摘要，不重新读取账本流水。</p>'+
    '</div>'+
    '<p class="small">只发送账户与流水的汇总摘要及本地测算，不含账本逐笔流水、商户与备注；不改变长期目标配置，不自动下单。买入金额为测算口径，由你确认后自行执行。</p></section>';
}
// 消费分类圆环：复用首页 assetDonut，颜色与首页同源
function consumptionDonutMarkup(month){
  if(typeof state==='undefined'||typeof assetDonut!=='function')return '';
  var xs=state.transactions.filter(function(t){return t.type==='expense'&&t.status==='posted'&&t.date&&t.date.indexOf(month)===0});
  var total=sum(xs,transactionSpend);
  if(!total)return '';
  var palette=['#356B72','#D2A64B','#7466A8','#C86E5D','#809079','#4E7A9A','#B08D57','#7C8F82'];
  var categories={};xs.forEach(function(t){categories[t.category||'未分类']=(categories[t.category||'未分类']||0)+transactionSpend(t)});
  var items=Object.entries(categories).sort(function(a,b){return b[1]-a[1]}).map(function(pair,i){return {id:'cf'+i,name:pair[0],value:pair[1],color:palette[i%palette.length]}});
  var legend=items.map(function(it){return '<div class="fusion-legend-row"><i style="--asset-color:'+it.color+'"></i><span>'+esc9(it.name)+'</span><b>'+assetPercent(it.value,total)+'</b><small>'+amt(it.value)+'</small></div>'}).join('');
  return '<section class="card fusion-donut-card"><div class="fusion-donut-head"><span class="caps">消费结构</span><h2>'+esc9(month)+' 消费占比</h2><p>与首页资产圆环同源的可视化，按已入账支出分类。</p></div><div class="fusion-donut-body"><div class="fusion-donut-visual">'+assetDonut(items,total,'本月消费',false)+'</div><div class="fusion-donut-legend">'+legend+'</div></div></section>';
}
function esc9(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function marketAllocation(){
  var active=fusionTabMemory.ma||'allocation';
  var items=[['allocation','配置建议'],['market','市场态势']];
  var both=items.map(function(x){return x[0]});
  return '<section class="card fusion-intro"><span class="caps">合并视图</span><h2>配置建议 · 市场态势</h2><p>两个页面已合为一处：先看配置边界与行动顺序，再看支撑执行节奏的市场证据。长期目标配置不因此改变。</p></section>'+
    fusionTabs('ma',items,active)+
    '<div id="fusion-ma-allocation" class="'+(active==='allocation'?'':'hidden')+'">'+allocation()+'</div>'+
    '<div id="fusion-ma-market" class="'+(active==='market'?'':'hidden')+'">'+market()+'</div>'+
    fusionAIUI('portfolio','AI 资产配置解读','基于账户汇总、目标配置与市场证据，给出大类层面的下一步动作与需确认项。','生成配置解读');
}
function cashFlow(){
  var active=fusionTabMemory.cf||'consumption';
  var month=(typeof filterMonth!=='undefined'&&filterMonth)?filterMonth:today().slice(0,7);
  var items=[['consumption','消费分析'],['ledger','现金流记录'],['annual','年度统计']];
  return '<section class="card fusion-intro"><span class="caps">合并视图</span><h2>现金流记录 · 消费分析</h2><p>记账、消费解读与年度统计合为一处：可录入流水、查看分类占比，也可按钱迹方式做年度收支统计。已入账支出不含内部转账与投资本金。</p></section>'+
    fusionTabs('cf',items,active)+
    '<div id="fusion-cf-consumption" class="'+(active==='consumption'?'':'hidden')+'">'+consumptionDonutMarkup(month)+consumption()+'</div>'+
    '<div id="fusion-cf-ledger" class="'+(active==='ledger'?'':'hidden')+'">'+ledger()+'</div>'+
    '<div id="fusion-cf-annual" class="'+(active==='annual'?'':'hidden')+'">'+(typeof annualStatsMarkup==='function'?annualStatsMarkup():'<section class="card empty">年度统计模块未加载</section>')+'</div>'+
    fusionAIUI('consumption','AI 消费与投资建议','按年份拆开消费大类与逐月占比，并结合你的真实持仓测算，给出消费约束建议和本期可执行的买入金额；不同年份不会合并。','生成消费与投资建议');
}
