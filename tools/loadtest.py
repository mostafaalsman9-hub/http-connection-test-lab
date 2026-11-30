#!/usr/bin/env python3
"""اختبار تحميل بسيط لسيرفرك أنت فقط. بدون مكتبات خارجية.
الاستخدام:  API_KEY=مفتاحك python3 tools/loadtest.py http://localhost:3000 -n 200 -c 20 [--delay 100]
"""
import argparse, json, os, statistics, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from collections import Counter

MAX_N, MAX_C = 5000, 100

def hit(url, key):
    req = urllib.request.Request(url, data=b"", method="POST", headers={"X-API-Key": key})
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            r.read(); code = r.status
    except urllib.error.HTTPError as e:
        code = e.code
    except Exception:
        code = 0  # فشل اتصال
    return code, (time.perf_counter() - t0) * 1000

def run(base, key, n, c, delay=0):
    url = base.rstrip("/") + "/api/ping" + (f"?delay={delay}" if delay else "")
    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=c) as ex:
        res = list(ex.map(lambda _: hit(url, key), range(n)))
    total = time.perf_counter() - t0
    codes = Counter(code for code, _ in res)
    ms = sorted(m for _, m in res)
    p95 = ms[min(len(ms) - 1, int(len(ms) * 0.95))]
    return {"requests": n, "concurrency": c, "seconds": round(total, 2), "rps": round(n / total, 1),
            "status": dict(codes), "min_ms": round(ms[0], 1), "avg_ms": round(statistics.mean(ms), 1),
            "p95_ms": round(p95, 1), "max_ms": round(ms[-1], 1)}

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("base_url", help="رابط الـ Lab بتاعك، مثال http://localhost:3000")
    ap.add_argument("-n", type=int, default=100); ap.add_argument("-c", type=int, default=10)
    ap.add_argument("--delay", type=int, default=0, help="تأخير على السيرفر بالمللي ثانية (لإظهار التزامن)")
    a = ap.parse_args()
    key = os.environ.get("API_KEY", "")
    if not key: sys.exit("حط المفتاح في المتغير API_KEY")
    if not (1 <= a.n <= MAX_N and 1 <= a.c <= MAX_C): sys.exit(f"n من 1 لـ {MAX_N} و c من 1 لـ {MAX_C}")
    print(json.dumps(run(a.base_url, key, a.n, a.c, a.delay), ensure_ascii=False, indent=2))
