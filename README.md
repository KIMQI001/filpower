# Filecoin Miner Power Dashboard

本地跑的 Web 仪表盘，从 [Filfox API](https://filfox.info) 拉算力数据并可视化展示。

## 功能

- ✅ 实时拉取所有节点的 Raw Byte Power 和 Quality Adjusted Power
- ✅ 显示 24h 变化率
- ✅ 算力趋势折线图（多节点叠加对比）
- ✅ Fault Sector 自动高亮告警
- ✅ 自动刷新（可配置间隔）
- ✅ 数据持久化到 JSONL 日志
- ✅ 深色主题，适合长时间盯盘

## 安装

```bash
cd fil-power
pip install flask requests
```

## 配置

编辑 `config.json`，把你的 miner ID 加进去：

```json
{
  "miners": [
    "f01234",
    "f05678"
  ],
  "refresh_interval": 60,
  "log_file": "fil-power.jsonl"
}
```

| 字段 | 说明 | 默认 |
|---|---|---|
| `miners` | Miner ID 列表（mainnet 是 `f0` 开头，testnet 是 `t0` 开头）| 必填 |
| `refresh_interval` | 浏览器端自动刷新间隔（秒） | 60 |
| `log_file` | 历史数据记录文件 | `fil-power.jsonl` |

## 启动

```bash
python fil-power-web.py
```

输出：

```
🌐 Dashboard: http://127.0.0.1:5000
   监控节点: 22 个
   日志文件: fil-power.jsonl
   刷新间隔: 60 秒
```

浏览器打开 `http://localhost:5000`。

## 高级用法

### 换端口

```bash
python fil-power-web.py --port 8080
```

### 允许局域网访问

```bash
python fil-power-web.py --host 0.0.0.0 --port 5000
# 然后同事在 http://你的IP:5000 就能访问
```

### 用别的配置文件

```bash
python fil-power-web.py --config my-config.json
```

### Debug 模式

```bash
python fil-power-web.py --debug
```

## 文件结构

```
fil-power/
├── fil-power-web.py       # Web 服务入口
├── config.json            # 当前配置（你的节点）
├── config.example.json    # 配置示例
├── fil-power.jsonl        # 历史数据（自动生成）
├── templates/
│   └── dashboard.html     # 仪表盘页面
└── static/
    ├── style.css          # 样式
    └── dashboard.js       # 前端逻辑 + Chart.js
```

## API 端点

| 路径 | 用途 |
|---|---|
| `GET /` | 仪表盘主页 |
| `GET /api/miners` | 列出配置的 miner ID |
| `GET /api/current` | 实时拉所有节点数据（调用 Filfox） |
| `GET /api/current/<miner_id>` | 拉单个节点 |
| `GET /api/history` | 读所有历史 |
| `GET /api/history/<miner_id>` | 读单个节点历史 |
| `GET /api/health` | 健康检查 |

## 常见问题

**Q: 提示 `fetch_failed`？**
A: Filfox API 偶发超时。可以点"手动刷新"重试，或调高 `refresh_interval`。

**Q: 显示 "24h: 0%"？**
A: 24h 变化率要日志里有 24h 前的记录才能算出来。跑一段时间后会自动显示。

**Q: 图表不显示？**
A: 要有至少一条历史记录才会画图。跑几分钟后会逐渐出现曲线。

## 故障排查

```bash
# 看 Filfox API 通不通
curl https://filfox.info/api/v1/address/f01234

# 看 Flask 跑起来没
curl http://localhost:5000/api/health
```

## 提示

- 数据在浏览器本地缓存 5000 条/节点
- 历史数据在 `fil-power.jsonl`，可以用任何工具（Excel / VSCode / `jq`）看
- `jq '.miner_id' fil-power.jsonl | sort | uniq` 看每个节点多少条记录