// Alice OS 消费统计 Web Worker —— 主线程零阻塞地把交易聚合为摘要。
// 只接收汇总所需的轻量字段；不接收账本逐笔明细的落盘，仅在内存中计算后回传聚合值。
self.onmessage = function(e){
  try{
    const d = e.data || {};
    const id = d.id;
    const rows = Array.isArray(d.rows) ? d.rows : [];
    const month = d.month || '';
    const sel = month === 'all12' ? rows : rows.filter(x => String(x.date||'').startsWith(month));
    let total = 0, income = 0, count = 0;
    const categories = {};
    for(const x of sel){
      const amt = Number(x.amount) || 0;
      if(x.type === 'expense'){ total += amt; count++; categories[x.category||'未分类'] = (categories[x.category||'未分类']||0) + amt; }
      else if(x.type === 'income'){ income += amt; }
    }
    const top = Object.entries(categories).sort((a,b)=>b[1]-a[1]).slice(0,8)
      .map(([name,value])=>({name,value,pct: total? Math.round(value/total*1000)/10 : 0}));
    self.postMessage({ id, ok:true, month, count, total, income, categories: top, at: Date.now() });
  }catch(err){
    self.postMessage({ id: e.data && e.data.id, ok:false, error: String(err && err.message || err) });
  }
};
