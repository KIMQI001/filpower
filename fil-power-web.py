#!/usr/bin/env python3
"""
Filecoin Miner Power Dashboard
==============================

本地跑的 Web 仪表盘，从 Filfox API 拉算力数据，可视化展示。

用法:
  python fil-power-web.py
  python fil-power-web.py --port 8080
  python fil-power-web.py --config my-config.json

浏览器打开 http://localhost:5000

依赖:
  pip install flask requests
"""

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

try:
    import requests
    from flask import Flask, render_template, jsonify, abort
except ImportError:
    print("ERROR: 需要安装依赖: pip install flask requests")
    sys.exit(1)


# ──────────────────────────────────────────────────────────────────────
# 配置
# ──────────────────────────────────────────────────────────────────────

FILFOX_API_BASE = "https://filfox.info/api/v1"
DEFAULT_PORT = 5000
DEFAULT_TIMEOUT = 30
DEFAULT_CONFIG = "config.json"
DEFAULT_LOG = "fil-power.jsonl"
USER_AGENT = "fil-power-dashboard/1.0"


# ──────────────────────────────────────────────────────────────────────
# 工具函数（复用之前的逻辑）
# ──────────────────────────────────────────────────────────────────────

def bytes_to_pib(num_bytes: float) -> float:
    return num_bytes / (1024 ** 5)


def format_power(num_bytes: float) -> str:
    """人话显示。"""
    if num_bytes is None:
        return "N/A"
    if num_bytes == 0:
        return "0 B"
    pib = bytes_to_pib(num_bytes)
    if pib >= 1:
        return f"{pib:.6f} PiB"
    tib = num_bytes / (1024 ** 4)
    if tib >= 1:
        return f"{tib:.4f} TiB"
    gib = num_bytes / (1024 ** 3)
    if gib >= 1:
        return f"{gib:.4f} GiB"
    mib = num_bytes / (1024 ** 2)
    return f"{mib:.2f} MiB"


def format_change(pct: float | None) -> str:
    if pct is None or pct == 0:
        return ""
    sign = "+" if pct >= 0 else ""
    return f"{sign}{pct:.2f}%"


def parse_filfox_value(field) -> float:
    if field is None:
        return 0.0
    if isinstance(field, dict):
        return float(field.get("value", 0) or 0)
    if isinstance(field, str):
        try:
            return float(field)
        except ValueError:
            return 0.0
    if isinstance(field, (int, float)):
        return float(field)
    return 0.0


def fetch_miner_info(miner_id: str) -> dict | None:
    """从 Filfox 拉取节点信息。"""
    url = f"{FILFOX_API_BASE}/address/{miner_id}"
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        response = requests.get(url, headers=headers, timeout=DEFAULT_TIMEOUT)
        if response.status_code == 404:
            return None
        response.raise_for_status()
        return response.json()
    except (requests.exceptions.RequestException, json.JSONDecodeError) as e:
        print(f"[{datetime.now()}] fetch {miner_id} 失败: {e}", file=sys.stderr)
        return None


def extract_power(data: dict) -> dict:
    """提取算力字段并加上计算指标。

    Filfox API 实际返回结构:
    {
      "id": "f0861590",
      "miner": {
        "rawBytePower": "1234567890000000000",     ← 字符串
        "qualityAdjPower": "9876543210000000000",
        "sectors": {
          "live": 100,
          "active": 95,
          "faulty": 5,
          "recovering": 0
        }
      }
    }
    """
    miner = data.get("miner") or {}

    rbp = parse_filfox_value(miner.get("rawBytePower"))
    qap = parse_filfox_value(miner.get("qualityAdjPower"))

    # sectors 信息
    sectors = miner.get("sectors") or {}
    active = int(sectors.get("active") or 0)
    fault = int(sectors.get("faulty") or 0)
    total = int(sectors.get("live") or 0)
    recovering = int(sectors.get("recovering") or 0)

    return {
        "miner_id": data.get("id") or data.get("address"),
        "raw_byte_power": rbp,
        "quality_adj_power": qap,
        "raw_byte_power_pib": bytes_to_pib(rbp),
        "quality_adj_power_pib": bytes_to_pib(qap),
        "rbp_change_24h": 0,    # Filfox 没返回这个字段，留 0
        "qap_change_24h": 0,
        "active_sector_count": active,
        "fault_sector_count": fault,
        "total_sector_count": total,
        "recovering_sector_count": recovering,
        "sector_size": int(miner.get("sectorSize") or 0),
        "balance": parse_filfox_value(data.get("balance")),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ──────────────────────────────────────────────────────────────────────
# 历史数据
# ──────────────────────────────────────────────────────────────────────

def load_history(log_file: Path, miner_id: str | None = None, max_age_days: int = 30) -> list[dict]:
    """从 JSONL 日志读历史记录。"""
    if not log_file.exists():
        return []

    cutoff = time.time() - (max_age_days * 86400)
    records = []

    try:
        with open(log_file, "r") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    record = json.loads(line)
                except json.JSONDecodeError:
                    continue

                if miner_id and record.get("miner_id") != miner_id:
                    continue

                ts = record.get("epoch") or 0
                if ts < cutoff:
                    continue

                records.append(record)
    except OSError as e:
        print(f"读历史失败: {e}", file=sys.stderr)

    return records


def log_record(log_file: Path, record: dict):
    """追加一条 JSONL 记录。"""
    try:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        with open(log_file, "a") as f:
            f.write(json.dumps(record) + "\n")
    except OSError as e:
        print(f"写日志失败: {e}", file=sys.stderr)


# ──────────────────────────────────────────────────────────────────────
# Flask 应用
# ──────────────────────────────────────────────────────────────────────

app = Flask(__name__, template_folder="templates", static_folder="static")

# 全局配置（启动时加载）
CONFIG = {
    "miners": [],
    "refresh_interval": 60,  # 默认 60 秒刷新
    "log_file": DEFAULT_LOG,
}


def load_config(config_path: Path):
    """加载配置文件。"""
    if not config_path.exists():
        print(f"⚠️  配置文件 {config_path} 不存在，使用默认空配置")
        return

    try:
        with open(config_path) as f:
            user_cfg = json.load(f)
        CONFIG.update(user_cfg)
        print(f"✓ 已加载配置 {config_path}")
    except (OSError, json.JSONDecodeError) as e:
        print(f"❌ 加载配置失败: {e}", file=sys.stderr)
        sys.exit(1)


# ─── 页面 ───

@app.route("/")
def index():
    return render_template(
        "dashboard.html",
        miners=CONFIG["miners"],
        refresh_interval=CONFIG["refresh_interval"],
    )


# ─── API ───

@app.route("/api/miners")
def api_miners():
    """返回配置的节点列表。"""
    return jsonify({"miners": CONFIG["miners"]})


@app.route("/api/current")
def api_current():
    """实时拉所有节点的算力（调用 Filfox API）。"""
    results = []
    log_path = Path(CONFIG["log_file"])

    for miner_id in CONFIG["miners"]:
        data = fetch_miner_info(miner_id)
        if not data:
            results.append({
                "miner_id": miner_id,
                "error": "fetch_failed",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })
            continue

        record = extract_power(data)
        results.append(record)

        # 写日志（仅成功的）
        log_entry = {
            "epoch": int(time.time()),
            **record,
        }
        log_record(log_path, log_entry)

    return jsonify({"results": results, "fetched_at": datetime.now(timezone.utc).isoformat()})


@app.route("/api/current/<miner_id>")
def api_current_one(miner_id):
    """拉单个节点的实时数据。"""
    if miner_id not in CONFIG["miners"]:
        abort(404, f"miner {miner_id} not configured")

    data = fetch_miner_info(miner_id)
    if not data:
        return jsonify({"error": "fetch_failed"}), 502

    return jsonify(extract_power(data))


@app.route("/api/history")
@app.route("/api/history/<miner_id>")
def api_history(miner_id: str | None = None):
    """从日志读历史数据。"""
    log_path = Path(CONFIG["log_file"])
    records = load_history(log_path, miner_id)

    # 按 miner_id + epoch 排序
    records.sort(key=lambda r: (r.get("miner_id", ""), r.get("epoch", 0)))

    return jsonify({
        "miner_id": miner_id,
        "records": records,
        "count": len(records),
    })


@app.route("/api/health")
def api_health():
    return jsonify({"status": "ok", "timestamp": datetime.now(timezone.utc).isoformat()})


# ──────────────────────────────────────────────────────────────────────
# 入口
# ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description="Filecoin Miner Power Dashboard",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--config",
        default=DEFAULT_CONFIG,
        help=f"配置文件路径（默认 {DEFAULT_CONFIG}）",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"端口（默认 {DEFAULT_PORT}）",
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="绑定地址（默认 127.0.0.1，改 0.0.0.0 可以从其他机器访问）",
    )
    parser.add_argument(
        "--debug",
        action="store_true",
        help="Flask debug 模式",
    )

    args = parser.parse_args()

    config_path = Path(args.config)
    load_config(config_path)

    if not CONFIG["miners"]:
        print("⚠️  还没有配置 miner ID。在 config.json 里加上：")
        print('  {"miners": ["f01234", "f05678"]}')
        print()

    print(f"\n🌐 Dashboard: http://{args.host}:{args.port}")
    print(f"   监控节点: {len(CONFIG['miners'])} 个")
    print(f"   日志文件: {CONFIG['log_file']}")
    print(f"   刷新间隔: {CONFIG['refresh_interval']} 秒")
    print(f"\n   Ctrl+C 停止\n")

    app.run(host=args.host, port=args.port, debug=args.debug)


if __name__ == "__main__":
    main()