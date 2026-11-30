'use strict';
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null ? '-' : Number(n).toLocaleString('en-US'));
const ms = (n) => (n == null ? '-' : (n < 10 ? n.toFixed(2) : n.toFixed(1)) + ' ms');
const keyInput = $('key');
keyInput.value = localStorage.getItem('lab_key') || '';
keyInput.addEventListener('input', () => localStorage.setItem('lab_key', keyInput.value.trim()));
const getKey = () => keyInput.value.trim();
const origin = location.origin;
$('ep').textContent = origin + '/api/ping';
$('curl').textContent = `curl -X POST "${origin}/api/ping" \\\n  -H "X-API-Key: YOUR_KEY"\n\n# 200 طلب متزامن (xargs):\nseq 200 | xargs -P 50 -I{} curl -s -o /dev/null -H "X-API-Key: YOUR_KEY" "${origin}/api/ping?delay=200"`;
$('py').textContent = `import requests\nr = requests.post("${origin}/api/ping",\n                  headers={"X-API-Key": "YOUR_KEY"}, timeout=10)\nprint(r.status_code, r.json())`;

async function j(url, opt) { const r = await fetch(url, opt); let d = null; try { d = await r.json(); } catch (_) {} return { r, d }; }

async function refreshStats() {
  try {
    const { d } = await j('/api/stats');
    $('s-total').textContent = fmt(d.total); $('s-ok').textContent = fmt(d.success); $('s-fail').textContent = fmt(d.failed);
    $('s-active').textContent = fmt(d.active_connections); $('s-peak').textContent = fmt(d.peak_concurrent);
    $('s-avg').textContent = ms(d.avg_ms); $('s-min').textContent = ms(d.min_ms); $('s-max').textContent = ms(d.max_ms);
    $('rejNote').textContent = d.rejected ? `طلبات مرفوضة بمفتاح خاطئ (غير محسوبة في الإجمالي): ${fmt(d.rejected)}` : '';
    if (document.activeElement !== $('maxLogs')) $('maxLogs').value = d.max_logs;
    $('live').textContent = 'متصل'; $('live').className = 'live';
  } catch (_) { $('live').textContent = 'انقطع الاتصال'; $('live').className = 'live off'; }
}

async function refreshChart() {
  try {
    const { d } = await j('/api/timeseries?minutes=60');
    drawChart(d);
  } catch (_) {}
}
function drawChart(data) {
  const c = $('chart'); const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = 220; c.width = W * dpr; c.height = H * dpr;
  const x = c.getContext('2d'); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  const padL = 36, padB = 24, padT = 10, padR = 8;
  const max = Math.max(5, ...data.map((p) => p.n));
  const bw = (W - padL - padR) / data.length;
  x.strokeStyle = '#222c4a'; x.fillStyle = '#8d98b8'; x.font = '11px sans-serif'; x.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const y = padT + (H - padT - padB) * (1 - i / 4); x.beginPath(); x.moveTo(padL, y); x.lineTo(W - padR, y); x.stroke(); x.fillText(Math.round(max * i / 4), padL - 5, y + 4); }
  data.forEach((p, i) => {
    const h = (H - padT - padB) * (p.n / max); const px = padL + i * bw;
    x.fillStyle = '#5b8cff'; x.fillRect(px + 1, H - padB - h, Math.max(1, bw - 2), h);
    if (p.failed) { const fh = (H - padT - padB) * (p.failed / max); x.fillStyle = '#ff5d6c'; x.fillRect(px + 1, H - padB - fh, Math.max(1, bw - 2), fh); }
  });
  x.fillStyle = '#8d98b8'; x.textAlign = 'center';
  [0, Math.floor(data.length / 2), data.length - 1].forEach((i) => { const t = new Date(data[i].t); x.fillText(t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), padL + i * bw + bw / 2, H - 6); });
}

$('send').addEventListener('click', async () => {
  const k = getKey(); const box = $('result'); box.hidden = false;
  if (!k) { box.className = 'result err'; box.innerHTML = '<div>أدخل مفتاح الاختبار أولًا.</div>'; return; }
  $('send').disabled = true;
  const t0 = performance.now();
  try {
    const { r, d } = await j('/api/ping', { method: 'POST', headers: { 'X-API-Key': k } });
    const rtt = performance.now() - t0;
    if (r.ok && d) {
      box.className = 'result good';
      box.innerHTML = `<div><span>الحالة</span><b>${r.status} نجاح</b></div><div><span>الرقم التسلسلي</span><b>#${d.seq}</b></div><div><span>Request ID</span><b>${d.request_id}</b></div><div><span>زمن الاستجابة الكلي (من المتصفح)</span><b>${rtt.toFixed(1)} ms</b></div><div><span>زمن المعالجة (من السيرفر)</span><b>${d.processing_ms} ms</b></div>`;
    } else {
      box.className = 'result err';
      box.innerHTML = `<div><span>الحالة</span><b>${r.status}</b></div><div><span>الخطأ</span><b>${(d && d.error) || 'unknown'}</b></div><div class="muted">الطلب لم يُسجَّل.</div>`;
    }
  } catch (e) { box.className = 'result err'; box.innerHTML = '<div>تعذر الوصول إلى السيرفر.</div>'; }
  $('send').disabled = false; refreshStats(); refreshChart(); if (unlocked) refreshLogs();
});

let unlocked = false;
async function refreshLogs() {
  const { r, d } = await j('/api/logs?limit=50', { headers: { 'X-API-Key': getKey() } });
  if (!r.ok) { unlocked = false; $('logsHint').textContent = 'المفتاح غير صحيح أو محظور مؤقتًا.'; $('logs').hidden = true; return; }
  unlocked = true; $('logs').hidden = false; $('logsHint').textContent = 'يظهر هذا الجدول لمن يملك المفتاح فقط.';
  const tb = $('logs').querySelector('tbody'); tb.textContent = '';
  for (const l of d.logs) {
    const tr = document.createElement('tr');
    const cells = [l.seq, l.received_at.replace('T', ' ').replace('Z', ''), l.request_id, l.ip, l.method, l.status, l.processing_ms + ' ms'];
    cells.forEach((v, i) => { const td = document.createElement('td'); td.textContent = v; if (i === 5) td.className = l.status < 400 ? 'st-ok' : 'st-bad'; tr.appendChild(td); });
    tb.appendChild(tr);
  }
}
$('unlock').addEventListener('click', refreshLogs);

$('clear').addEventListener('click', async () => {
  if (!getKey()) return alert('أدخل المفتاح أولًا.');
  if (!confirm('سيتم حذف كل سجلات الاختبار وتصفير الإحصائيات نهائيًا. هل أنت متأكد؟')) return;
  const { r } = await j('/api/logs?confirm=yes', { method: 'DELETE', headers: { 'X-API-Key': getKey() } });
  alert(r.ok ? 'تم المسح.' : 'فشل المسح: المفتاح غير صحيح.');
  refreshStats(); refreshChart(); if (unlocked) refreshLogs();
});
$('saveMax').addEventListener('click', async () => {
  const { r, d } = await j('/api/settings?max_logs=' + encodeURIComponent($('maxLogs').value), { method: 'POST', headers: { 'X-API-Key': getKey() } });
  alert(r.ok ? 'تم حفظ الحد: ' + d.max_logs : 'فشل: ' + ((d && d.error) || r.status));
  refreshStats();
});

refreshStats(); refreshChart();
setInterval(refreshStats, 2000); setInterval(refreshChart, 10000);
window.addEventListener('resize', refreshChart);
