#!/usr/bin/env python3
"""بوت تيليجرام صغير يختبر الـ Lab بتاعك فقط (long polling، بدون مكتبات).
المتغيرات (كلها من البيئة، مفيش أسرار في الريبو):
  BOT_TOKEN   توكن البوت من BotFather
  LAB_URL     رابط الـ Lab بتاعك (مثال http://localhost:3000)
  API_KEY     مفتاح الـ Lab
  OWNER_ID    رقم حسابك في تيليجرام (اعرفه بأمر /id من البوت). البوت يتجاهل أي حد غيرك.
الأوامر: /id  /ping  /load N M   (N حد أقصى 500، M حد أقصى 50)
"""
import json, os, sys, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from loadtest import run, hit

TOKEN, LAB, KEY = os.environ.get("BOT_TOKEN"), os.environ.get("LAB_URL"), os.environ.get("API_KEY")
OWNER = os.environ.get("OWNER_ID", "")
if not (TOKEN and LAB and KEY): sys.exit("لازم BOT_TOKEN و LAB_URL و API_KEY")
API = f"https://api.telegram.org/bot{TOKEN}/"

def tg(method, **p):
    data = urllib.parse.urlencode(p).encode()
    with urllib.request.urlopen(urllib.request.Request(API + method, data=data), timeout=60) as r:
        return json.load(r)

def reply(chat, text): tg("sendMessage", chat_id=chat, text=text)

def handle(msg):
    uid, chat, text = str(msg["from"]["id"]), msg["chat"]["id"], (msg.get("text") or "").strip()
    if text.startswith("/id"): return reply(chat, f"رقمك: {uid}")
    if not OWNER or uid != OWNER: return  # تجاهل الغرباء
    parts = text.split()
    if parts and parts[0].startswith("/ping"):
        code, ms = hit(LAB.rstrip("/") + "/api/ping", KEY)
        reply(chat, f"الحالة {code} في {ms:.1f} ms")
    elif parts and parts[0].startswith("/load"):
        try: n, c = int(parts[1]), int(parts[2])
        except Exception: return reply(chat, "الاستخدام: /load N M")
        if not (1 <= n <= 500 and 1 <= c <= 50): return reply(chat, "N من 1 لـ 500 و M من 1 لـ 50")
        reply(chat, json.dumps(run(LAB, KEY, n, c), ensure_ascii=False, indent=1))
    else:
        reply(chat, "الأوامر: /ping  /load N M  /id")

offset = None
print("البوت شغال. اضغط Ctrl+C للإيقاف.")
while True:
    try:
        r = tg("getUpdates", timeout=30, **({"offset": offset} if offset else {}))
        for u in r.get("result", []):
            offset = u["update_id"] + 1
            if "message" in u: handle(u["message"])
    except KeyboardInterrupt: break
    except Exception as e:
        print("خطأ:", type(e).__name__); time.sleep(3)
