/**
 * 每日市场事实更新（GitHub Actions / 手动均可运行）
 *
 * 原则（严格遵守 Alice 市场数据契约）：
 *  - 只更新"能抓到且口径一致"的观测；抓不到就保留上一次权威值，绝不编造、绝不伪造时间。
 *  - 宏观月报（CPI/M2/社融/PMI）按月发布，不每天抓；保留发布日 observedAt，按 monthly cadence 自然判定。
 *  - PE 分位一手源暂不可稳定抓取：保留权威快照，到期由前端按 cadence 自动标"已过期"。
 *  - 国债收益率走中债（中国债券信息网）官方历史查询接口，按"中债国债收益率曲线"口径取 10 年期。
 *  - signal 恒 0（非买卖信号）；账本只写元数据，不写逐笔流水。
 *
 * 数据源：中债国债收益率曲线（10年）、新浪财经公开行情（沪深300指数点位、黄金延期 Au(T+D)、在岸人民币汇率）。
 * 可选同步 Cloudflare KV：设置 CF_API_TOKEN / CF_ACCOUNT_ID / CF_KV_NAMESPACE 三个环境变量即可。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const TARGET = resolve(HERE, '../data/market-facts.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const SINA_REF = 'https://finance.sina.com.cn';
const CADENCE_HOURS = { realtime: 1, intraday: 8, daily: 72, weekly: 240, monthly: 1488, quarterly: 3360, event: 720 };

async function fetchSina(code) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`https://hq.sinajs.cn/list=${code}`, {
      headers: { 'User-Agent': UA, 'Referer': SINA_REF },
      signal: ctl.signal
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    let text;
    try { text = new TextDecoder('gbk').decode(buf); } catch { text = buf.toString('utf8'); }
    const m = text.match(/="([^"]*)"/);
    if (!m || !m[1]) throw new Error('新浪返回空值');
    return m[1].split(',');
  } finally { clearTimeout(timer); }
}

// 中债国债收益率曲线：中国债券信息网官方历史查询（akshare bond_china_yield 同源接口）
// 返回 HTML 表格，含"曲线名称/日期/3月.../10年/30年"列；按"中债国债收益率曲线"过滤取 10 年。
async function fetchChinaBondYield() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const today = new Date();
    const start = new Date(today.getTime() - 20 * 86400e3);
    const fmt = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    const url = `https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery?startDate=${fmt(start)}&endDate=${fmt(today)}&gjqx=0&qxId=ycqx&locale=cn_ZH`;
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    if (!r.ok) throw new Error('中债 HTTP ' + r.status);
    const html = (await r.text()).replace(/&nbsp;/g, '');
    const tables = html.match(/<table[\s\S]*?<\/table>/g) || [];
    let best = null;
    for (const t of tables) {
      const rows = t.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
      for (const row of rows) {
        const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g) || [])
          .map(c => c.replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim());
        if (!cells.some(c => c === '中债国债收益率曲线')) continue;
        const date = cells.find(c => /^\d{4}-\d{2}-\d{2}$/.test(c));
        const di = cells.indexOf(date);
        // 列: [曲线名称, 日期, 3月, 6月, 1年, 3年, 5年, 7年, 10年, 30年] -> 10年 = 日期索引 + 7
        const value = num(cells[di + 7]);
        if (!date || value === null || value <= 0) continue;
        if (!best || date > best.date) best = { date, value };
      }
    }
    if (!best) throw new Error('中债表格未找到国债10年数据');
    return { value: best.value, observedAt: new Date(best.date + 'T00:00:00Z').toISOString(), date: best.date };
  } finally { clearTimeout(timer); }
}

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const inBeijing = d => new Date(d.getTime() + 8 * 3600e3).toISOString();

// 各抓取器：返回 {id, value, change, note, observedAt} 或 null（抓不到就跳过）
const FETCHERS = {
  // 中国10年期国债收益率（daily）：中债官方曲线，observedAt 用数据发布日期而非抓取日
  'bond-cn-10y-yield': async () => {
    const got = await fetchChinaBondYield();
    if (!got) return null;
    return {
      value: got.value,
      change: null,
      observedAt: got.observedAt,
      note: `${got.date} 中债国债收益率曲线 10 年期 ${got.value.toFixed(4)}%（中国债券信息网官方历史查询，akshare 同源口径）。signal 恒0，非买卖信号。`
    };
  },
  // 沪深300指数点位（daily）：页面 equity 组原本只有 PE 分位，这里新增指数点位作为可日更事实
  'equity-hs300-index': async () => {
    const f = await fetchSina('s_sh000300');
    const value = num(f[1]);
    if (value === null || value <= 0) return null;
    return {
      value,
      change: num(f[3]),
      note: `沪深300指数 ${value.toFixed(2)} 点，日涨跌 ${f[3]}%。新浪财经公开行情，仅作市场事实，signal 恒0非买卖信号。`,
      observedAt: null // 当天抓取时间
    };
  },
  // 上金所黄金延期 Au(T+D)（daily）：与页面期货与商品组 Au99.99 口径接近的人民币克价
  'futures-gold-autd': async () => {
    const f = await fetchSina('gds_AUTD');
    const value = num(f[0]);
    if (value === null || value <= 0) return null;
    const prev = num(f[7]), pct = num(f[11]);
    const change = pct !== null ? pct : (prev ? Number(((value - prev) / prev * 100).toFixed(2)) : null);
    return {
      value,
      change,
      note: `上金所黄金延期 Au(T+D) ${value.toFixed(2)} 元/克，较前收盘 ${pct === null ? '见来源' : (pct > 0 ? '+' : '') + pct + '%'}。新浪财经公开行情，非 Au99.99 现货但同为上金所人民币黄金口径；signal 恒0非买卖信号。`,
      observedAt: null
    };
  },
  // 在岸人民币兑美元（daily）：美元/资金环境相关事实
  'global-usdcny': async () => {
    const f = await fetchSina('fx_susdcny');
    const value = num(f[8]) || num(f[1]);
    if (value === null || value <= 0) return null;
    return {
      value: Number(value.toFixed(4)),
      change: num(f[10]),
      note: `在岸人民币兑美元 ${value.toFixed(4)}。新浪财经公开行情，观察美元与资金环境，signal 恒0非买卖信号。`,
      observedAt: null
    };
  }
};

// 新增观测的模板（仅当仓库快照里尚不存在时才插入；已存在则原地更新）
const NEW_OBS = {
  'equity-hs300-index': {
    id: 'equity-hs300-index', group: 'equity', label: '沪深300指数', unit: '点', signal: 0,
    cadence: 'daily', source: '新浪财经', sourceUrl: 'https://finance.sina.com.cn/',
    freshness_threshold_hours: 72
  },
  'futures-gold-autd': {
    id: 'futures-gold-autd', group: 'futures', label: '黄金延期 Au(T+D)', unit: '元/克', signal: 0,
    cadence: 'daily', source: '新浪财经 · 上海黄金交易所', sourceUrl: 'https://finance.sina.com.cn/',
    freshness_threshold_hours: 72
  },
  'global-usdcny': {
    id: 'global-usdcny', group: 'global', label: '在岸人民币兑美元', unit: '', signal: 0,
    cadence: 'daily', source: '新浪财经', sourceUrl: 'https://finance.sina.com.cn/',
    freshness_threshold_hours: 72
  }
};

async function syncKV(text) {
  const { CF_API_TOKEN: token, CF_ACCOUNT_ID: account, CF_KV_NAMESPACE: ns } = process.env;
  if (!token || !account || !ns) return { skipped: true };
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${ns}/values/market-facts.json`;
  const r = await fetch(url, { method: 'PUT', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }, body: text });
  if (!r.ok) throw new Error('KV 同步 HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return { ok: true };
}

async function main() {
  const raw = JSON.parse(await readFile(TARGET, 'utf8'));
  const data = { ...raw, observations: [...(raw.observations || [])], errors: [] };
  const fetchedAt = new Date().toISOString();
  const byId = new Map(data.observations.map(o => [o.id, o]));

  for (const [id, fetcher] of Object.entries(FETCHERS)) {
    try {
      const got = await fetcher();
      if (!got) { data.errors.push(`${id}: 抓取结果为空，保留上次权威值`); continue; }
      let row = byId.get(id);
      if (!row) { row = { ...NEW_OBS[id] }; data.observations.push(row); byId.set(id, row); }
      row.value = got.value;
      if (got.change !== null && got.change !== undefined) row.change = got.change;
      row.note = got.note;
      row.observedAt = got.observedAt || fetchedAt;
      row.fetchedAt = fetchedAt;
    } catch (e) {
      data.errors.push(`${id}: ${e.message}（保留上次权威值，不编造）`);
    }
  }

  // 顶层时间戳与说明
  data.fetchedAt = fetchedAt;
  data.asOf = fetchedAt;
  data.updated_at = fetchedAt;
  data.note = `自动更新快照：行情类（沪深300指数、黄金延期、汇率、中债10年国债收益率）每日抓取；宏观月报与估值分位保留权威发布值并按 cadence 到期判定。抓取失败项见 errors，绝不以旧值冒充当前。`;

  // 按与前端 AliceMarket.assess 一致的口径重算 cards / coverage / freshness
  const staleOf = o => {
    const h = CADENCE_HOURS[o.cadence] ?? 72;
    const t = Date.parse(o.observedAt);
    return !Number.isFinite(t) || (Date.now() - t) / 36e5 > h;
  };
  const groups = ['global', 'industry', 'equity', 'bond', 'futures', 'events'];
  const fresh = data.observations.filter(o => !staleOf(o));
  const covered = new Set(fresh.map(o => o.group));
  for (const g of groups) {
    const rows = data.observations.filter(o => o.group === g);
    const f = rows.filter(o => !staleOf(o)).length;
    data.cards = (data.cards || []).map(c => c.id === g
      ? { ...c, observation_count: rows.length, covered: f > 0, freshness: rows.length ? Math.round(f / rows.length * 100) : 0 }
      : c);
  }
  data.coverage = Math.round(covered.size / groups.length * 100);
  data.freshness = data.observations.length ? Math.round(fresh.length / data.observations.length * 100) : 0;

  const text = JSON.stringify(data, null, 2) + '\n';
  await writeFile(TARGET, text, 'utf8');
  console.log(`[update-market] ${inBeijing(new Date())} 北京时间`);
  console.log(`[update-market] 观测 ${data.observations.length} 条，新鲜 ${fresh.length} 条，覆盖率 ${data.coverage}%，新鲜度 ${data.freshness}%`);
  data.errors.forEach(e => console.log('[update-market] 提示: ' + e));
  try {
    const kv = await syncKV(text);
    console.log(kv.skipped ? '[update-market] 未配置 CF 变量，跳过 KV 同步（同源直读路径已更新）' : '[update-market] KV 同步成功');
  } catch (e) {
    console.log('[update-market] KV 同步失败: ' + e.message);
    process.exitCode = 0; // KV 失败不阻断 Pages 更新
  }
}

main().catch(e => { console.error('[update-market] 失败: ' + e.message); process.exit(1); });
