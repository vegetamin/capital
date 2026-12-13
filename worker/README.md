# Alice OS 市场态势 Worker（可选动态升级轨）

> 主轨已用仓库内 `data/market-facts.json` 静态同源直读，零密钥、零部署即可用。
> 本 Worker 用于**将来持续自动更新**：定时抓取公开行情写入 KV，页面点"更新市场事实"或配了 Worker 地址即走它。

## 端点
- `GET  /v1/market` — 读 KV 返回市场事实 JSON（Bearer 访问口令）
- `POST /market` — 同上（兼容前端现有调用）
- `POST /v1/chat/completions` — 转发到模型网关（固定 x-wb-webapp-access-key=env.GATEWAY_KEY，allow_paid 硬编码 false）
- `OPTIONS` — 204 预检；其他方法/路径 405/404

## 部署三步
1. `npx wrangler login`
2. `npx wrangler kv namespace create MARKET_KV` → 把 id 填进 `wrangler.toml`
3. 设置密钥并部署：
   ```bash
   npx wrangler secret put ALICE_ACCESS_TOKEN   # 与页面"访问口令"填同一个字符串
   npx wrangler secret put GATEWAY_KEY          # wbgw_ 网关密钥，仅此一处
   npx wrangler deploy
   ```

## 首次写入 KV（用阶段1手动初始值）
```bash
npx wrangler kv key put --binding=MARKET_KV market-facts.json ../data/market-facts.json
```

## 环境变量清单
| 名称 | 类型 | 说明 |
|---|---|---|
| GATEWAY_KEY | Secret | wbgw_ 网关调用密钥，只进 Worker |
| ALICE_ACCESS_TOKEN | Secret | 页面访问口令（页面与 Worker 各持同一字符串） |
| ALLOWED_ORIGIN | Var | https://vegetamin.github.io |
| GATEWAY_URL | Var(可选) | 默认固定带 sharecode 地址 |
| MARKET_KV | KV 绑定 | 存 market-facts.json |

## 安全边界
- 网关 key 永不进前端/仓库；前端只见访问口令这一个字符串。
- allow_paid 硬编码 false，请求无法覆盖。
- 抓不到数据 / 观测超 cadence 阈值 → 前端按 freshness 回退"证据不足"，不返回编造或过期数字。
- 不修改长期目标配置、不产出买卖指令；账本逐笔流水不进入任何请求体或日志。
