/* ============================================================
 * Filecoin Miner Power Dashboard — Frontend
 * ============================================================ */

const CONFIG = window.CONFIG;
const STATE = {
    chart: null,
    history: {},          // miner_id -> [records]
    lastFetchAt: null,
    pollTimer: null,
    isFetching: false,
};

// ──────────────────────────────────────────────────────────────
// 工具函数
// ──────────────────────────────────────────────────────────────

function formatPower(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const pib = bytes / Math.pow(1024, 5);
    if (pib >= 1) return `${pib.toFixed(6)} PiB`;
    const tib = bytes / Math.pow(1024, 4);
    if (tib >= 1) return `${tib.toFixed(4)} TiB`;
    const gib = bytes / Math.pow(1024, 3);
    if (gib >= 1) return `${gib.toFixed(4)} GiB`;
    const mib = bytes / Math.pow(1024, 2);
    return `${mib.toFixed(2)} MiB`;
}

function formatPowerPib(pib) {
    if (pib == null) return '—';
    if (pib >= 1) return `${pib.toFixed(4)} PiB`;
    return `${(pib * 1024).toFixed(2)} TiB`;
}

function formatChange(pct) {
    if (pct == null || pct === 0) return { text: '', cls: 'change-neutral' };
    const sign = pct >= 0 ? '+' : '';
    return {
        text: `${sign}${pct.toFixed(2)}%`,
        cls: pct >= 0 ? 'change-positive' : 'change-negative',
    };
}

function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleString('zh-CN', { hour12: false });
}

function formatRelative(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return `${Math.floor(diff)} 秒前`;
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    return d.toLocaleTimeString('zh-CN', { hour12: false });
}

// ──────────────────────────────────────────────────────────────
// 状态指示
// ──────────────────────────────────────────────────────────────

function setStatus(state) {
    const el = document.getElementById('status-indicator');
    el.classList.remove('status-ok', 'status-error', 'status-checking');
    el.classList.add(`status-${state}`);
}

function setLastUpdated(iso) {
    document.getElementById('last-updated').textContent =
        `更新于 ${formatRelative(iso)} (${formatTime(iso)})`;
}

// ──────────────────────────────────────────────────────────────
// API 调用
// ──────────────────────────────────────────────────────────────

async function fetchCurrent() {
    if (STATE.isFetching) return;
    STATE.isFetching = true;
    setStatus('checking');
    document.getElementById('refresh-btn').disabled = true;

    try {
        const res = await fetch('/api/current');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        STATE.lastFetchAt = data.fetched_at;
        setLastUpdated(data.fetched_at);

        // 把当前数据也写进 history（前端缓存）
        data.results.forEach(r => {
            if (r.error) return;
            const minerId = r.miner_id;
            if (!STATE.history[minerId]) STATE.history[minerId] = [];
            STATE.history[minerId].push({
                epoch: Math.floor(Date.now() / 1000),
                ...r,
            });
            // 限制每个节点最多 5000 条
            if (STATE.history[minerId].length > 5000) {
                STATE.history[minerId] = STATE.history[minerId].slice(-5000);
            }
        });

        renderOverview(data.results);
        renderMinerGrid(data.results);
        renderChart();

        const allOk = data.results.every(r => !r.error);
        setStatus(allOk ? 'ok' : 'error');
    } catch (e) {
        console.error('fetch failed', e);
        setStatus('error');
        document.getElementById('last-updated').textContent = `刷新失败: ${e.message}`;
    } finally {
        STATE.isFetching = false;
        document.getElementById('refresh-btn').disabled = false;
    }
}

async function fetchHistory() {
    try {
        const res = await fetch('/api/history');
        if (!res.ok) return;
        const data = await res.json();

        // 按 miner_id 整理
        const grouped = {};
        (data.records || []).forEach(r => {
            if (!grouped[r.miner_id]) grouped[r.miner_id] = [];
            grouped[r.miner_id].push(r);
        });
        STATE.history = grouped;
        renderChart();
    } catch (e) {
        console.error('history fetch failed', e);
    }
}

// ──────────────────────────────────────────────────────────────
// 渲染
// ──────────────────────────────────────────────────────────────

function renderOverview(results) {
    const total = results.length;
    const okResults = results.filter(r => !r.error);
    const totalRbp = okResults.reduce((sum, r) => sum + (r.raw_byte_power || 0), 0);
    const totalQap = okResults.reduce((sum, r) => sum + (r.quality_adj_power || 0), 0);
    const totalFault = okResults.reduce((sum, r) => sum + (r.fault_sector_count || 0), 0);

    document.getElementById('stat-total').textContent = total;
    document.getElementById('stat-total-rbp').textContent = formatPower(totalRbp);
    document.getElementById('stat-total-qap').textContent = formatPower(totalQap);
    document.getElementById('stat-total-fault').textContent = totalFault;

    const faultCard = document.getElementById('fault-card');
    if (totalFault > 0) {
        faultCard.style.display = 'block';
    } else {
        faultCard.style.display = 'none';
    }
}

function renderMinerGrid(results) {
    const grid = document.getElementById('miner-grid');
    grid.innerHTML = '';

    results.forEach(r => {
        const card = document.createElement('div');
        card.className = 'miner-card';

        if (r.error) {
            card.classList.add('fetch-failed');
            card.innerHTML = `
                <div class="miner-id">${r.miner_id}</div>
                <div style="color: var(--accent-warm);">⚠️ 拉取失败</div>
            `;
            grid.appendChild(card);
            return;
        }

        if (r.fault_sector_count > 0) {
            card.classList.add('has-fault');
        }

        const rbpChange = formatChange(r.rbp_change_24h);
        const qapChange = formatChange(r.qap_change_24h);

        card.innerHTML = `
            <div class="miner-id">${r.miner_id}</div>
            <div class="miner-stats">
                <div class="miner-stat">
                    <span class="miner-stat-label">Raw Power</span>
                    <span class="miner-stat-value">${formatPower(r.raw_byte_power)}</span>
                    <span class="miner-stat-sub ${rbpChange.cls}">${rbpChange.text || '24h: 0%'}</span>
                </div>
                <div class="miner-stat">
                    <span class="miner-stat-label">QAP</span>
                    <span class="miner-stat-value">${formatPower(r.quality_adj_power)}</span>
                    <span class="miner-stat-sub ${qapChange.cls}">${qapChange.text || '24h: 0%'}</span>
                </div>
            </div>
            <div class="miner-meta">
                <span>Sectors: ${r.active_sector_count || 0} active / ${r.total_sector_count || 0} total</span>
                ${r.fault_sector_count > 0
                    ? `<span class="fault-warn">⚠️ ${r.fault_sector_count} fault</span>`
                    : '<span style="color: var(--accent);">● healthy</span>'}
            </div>
        `;

        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
            window.open(`https://filfox.info/en/address/${r.miner_id}`, '_blank');
        });

        grid.appendChild(card);
    });
}

function renderChart() {
    const canvas = document.getElementById('power-chart');
    if (!canvas) return;

    // 准备数据集：每个节点两条线（RBP + QAP）
    const datasets = [];
    const colors = [
        '#60a5fa', '#4ade80', '#fbbf24', '#f87171',
        '#a78bfa', '#fb7185', '#34d399', '#facc15',
    ];

    const minerIds = Object.keys(STATE.history);
    if (minerIds.length === 0) {
        if (STATE.chart) {
            STATE.chart.destroy();
            STATE.chart = null;
        }
        return;
    }

    minerIds.forEach((minerId, idx) => {
        const records = STATE.history[minerId] || [];
        const color = colors[idx % colors.length];

        // RBP
        datasets.push({
            label: `${minerId.slice(0, 8)}... RBP`,
            data: records.map(r => ({
                x: new Date((r.epoch || 0) * 1000),
                y: r.raw_byte_power_pib || 0,
            })),
            borderColor: color,
            backgroundColor: color + '20',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.2,
        });

        // QAP (虚线)
        datasets.push({
            label: `${minerId.slice(0, 8)}... QAP`,
            data: records.map(r => ({
                x: new Date((r.epoch || 0) * 1000),
                y: r.quality_adj_power_pib || 0,
            })),
            borderColor: color,
            backgroundColor: 'transparent',
            borderWidth: 1.5,
            borderDash: [4, 4],
            pointRadius: 0,
            tension: 0.2,
        });
    });

    if (STATE.chart) {
        STATE.chart.data.datasets = datasets;
        STATE.chart.update('none');
        return;
    }

    STATE.chart = new Chart(canvas, {
        type: 'line',
        data: { datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'nearest',
                intersect: false,
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#e7e9ea',
                        font: { size: 11 },
                        boxWidth: 12,
                    },
                },
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            return `${ctx.dataset.label}: ${ctx.parsed.y.toFixed(4)} PiB`;
                        },
                    },
                },
            },
            scales: {
                x: {
                    type: 'time',
                    time: {
                        displayFormats: {
                            minute: 'HH:mm',
                            hour: 'MM-dd HH:mm',
                            day: 'MM-dd',
                        },
                    },
                    ticks: { color: '#8b98a5' },
                    grid: { color: '#2a3441' },
                },
                y: {
                    ticks: {
                        color: '#8b98a5',
                        callback: (v) => `${v.toFixed(2)} PiB`,
                    },
                    grid: { color: '#2a3441' },
                    beginAtZero: false,
                },
            },
        },
    });
}

// ──────────────────────────────────────────────────────────────
// 启动
// ──────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
    // 手动刷新
    document.getElementById('refresh-btn').addEventListener('click', fetchCurrent);

    // 首次加载
    fetchHistory().then(fetchCurrent);

    // 自动轮询
    STATE.pollTimer = setInterval(fetchCurrent, CONFIG.refreshInterval);
});

// 页面隐藏时停止轮询，可见时恢复
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        if (STATE.pollTimer) clearInterval(STATE.pollTimer);
    } else {
        STATE.pollTimer = setInterval(fetchCurrent, CONFIG.refreshInterval);
        fetchCurrent();
    }
});