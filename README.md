# HTTP Connection Test Lab

موقع عربي (Backend + Frontend) لاختبار وتسجيل اتصالات HTTP على سيرفر تملكه. بدون أي مكتبات خارجية: Node 22.13+ وSQLite المدمج (`node:sqlite`).

## التشغيل محليًا
```bash
node server.js            # المنفذ 3000
# عند أول تشغيل يُولَّد مفتاح الاختبار ويُطبع في الطرفية ويُحفظ في قاعدة البيانات
API_KEY=مفتاحك_السري PORT=3000 node server.js   # أو حدده بنفسك
```
افتح `http://localhost:3000` وألصق المفتاح في الخانة.

## المتغيرات
| المتغير | الافتراضي | المعنى |
|---|---|---|
| `API_KEY` | يُولَّد تلقائيًا | مفتاح تسجيل الطلبات |
| `ADMIN_KEY` | نفس `API_KEY` | مفتاح عرض السجل (IP) والمسح والإعدادات |
| `PORT` | 3000 | المنفذ |
| `DATA_DIR` | `./data` | مجلد قاعدة SQLite (يجب أن يكون تخزينًا دائمًا) |
| `MAX_LOGS` | 10000 | الحد الأقصى للسجلات (قابل للتعديل من الواجهة) |
| `TRUST_PROXY` | 0 | ضع `1` خلف Nginx/Cloudflare/PaaS ليُقرأ IP الحقيقي من `X-Forwarded-For` |

## الـ API
`/api/ping` يقبل أي Method (GET/POST/PUT/...). المفتاح في `X-API-Key` أو `Authorization: Bearer`.
```bash
curl -X POST https://موقعك/api/ping -H "X-API-Key: المفتاح"
```
الرد: `seq`, `request_id`, `received_at` (ISO بالمللي ثانية), `status`, `processing_ms`, `active_connections`.
- بدون مفتاح صحيح: 401 ولا يُسجَّل (يُحسب فقط في عداد "المرفوضة"). أكثر من 20 مفتاحًا خاطئًا في الدقيقة من نفس IP: 429.
- `?delay=300` يؤخر الرد (حد أقصى 5000ms)، و`?status=500` يعيد حالة فشل تجريبية.

| Endpoint | الوصول |
|---|---|
| `GET /api/stats` | عام: إجماليات فقط بدون IP |
| `GET /api/timeseries?minutes=60` | عام |
| `GET /api/logs?limit=50` | بالمفتاح: يشمل IP |
| `DELETE /api/logs?confirm=yes` | بالمفتاح: يمسح السجلات ويصفّر الإحصائيات |
| `POST /api/settings?max_logs=5000` | بالمفتاح |

## اختبار التزامن
```bash
seq 500 | xargs -P 100 -I{} curl -s -o /dev/null -H "X-API-Key: المفتاح" "https://موقعك/api/ping?delay=200"
```
ثم قارن "إجمالي الطلبات" مع 500. التسجيل (العدّاد + السجل) معاملة SQLite واحدة، فلا تضيع العدادات. بوت تيليجرام (Python):
```python
import requests
r = requests.post("https://موقعك/api/ping", headers={"X-API-Key": "المفتاح"}, timeout=10)
print(r.status_code, r.json())
```

## النشر
المهم: SQLite تحتاج **قرصًا دائمًا**. المنصات اللي تمسح الملفات عند كل نشر (Vercel، الخطة المجانية في Render) لن تحفظ البيانات.
1. **VPS (الأفضل):** `docker build -t lab . && docker run -d --restart=always -p 3000:3000 -v lab-data:/data -e API_KEY=مفتاحك lab` ثم Nginx/Caddy لـ HTTPS.
2. **Render:** `render.yaml` جاهز (يحتاج خطة مدفوعة للقرص).
3. **Fly.io / Railway:** أنشئ Volume مركّبًا على `/data` وضع `DATA_DIR=/data`.

## ملاحظات صريحة
- "الاتصالات النشطة" = طلبات `/api/ping` قيد المعالجة لحظيًا (تُحسب في الذاكرة). أعلى تزامن يُحفظ في القاعدة. المعالجة سريعة جدًا، فلإظهار تزامن حقيقي استخدم `?delay=`.
- الرسم البياني يُبنى من السجلات المحفوظة، فإذا قلّمها الحد الأقصى تختفي النقاط القديمة منه (الإجماليات لا تتأثر).
- المفتاح في المتصفح يُحفظ في `localStorage` عندك فقط. لا يوجد أي طلب خارج السيرفر.

## التشغيل على الموبايل (Termux) — مجاني
1. ثبّت Termux من F-Droid (نسخة Play Store قديمة). ثم:
```bash
pkg update -y && pkg upgrade -y
pkg install -y nodejs git
node -v        # لازم 22.13 أو أحدث (node:sqlite)
git clone https://github.com/mostafaalsman9-hub/http-connection-test-lab
cd http-connection-test-lab
```
2. شغّله بمفتاحك السري (البيانات تتحفظ في مجلد `data/` داخل Termux):
```bash
termux-wake-lock                       # يمنع الموبايل من إيقاف Termux
API_KEY="ضع_مفتاح_طويل_عشوائي" node server.js
```
افتح `http://localhost:3000` في متصفح الموبايل. من جهاز على نفس الواي فاي: `http://IP_الموبايل:3000` (اعرف الـ IP بـ `ifconfig`).
3. لتبقى الخدمة شغالة: اترك Termux مفتوحًا، وفعّل `termux-wake-lock`، واستثنِ Termux من توفير البطارية في إعدادات أندرويد. للتشغيل في الخلفية: `nohup env API_KEY="..." node server.js > lab.log 2>&1 &`.
4. للوصول من بوت تيليجرام أو من الإنترنت (اختياري): Cloudflare Tunnel السريع:
```bash
pkg install -y cloudflared
cloudflared tunnel --url http://localhost:3000
```
سيظهر رابط `https://....trycloudflare.com`. استخدمه كـ Endpoint: `/api/ping`. الرابط يتغير كل مرة تشغّل فيها الأمر. وفي هذه الحالة شغّل السيرفر بـ `TRUST_PROXY=1` ليُسجَّل الـ IP الحقيقي.

**تنبيه أمني:** أي شخص يعرف الرابط يقدر يرى الصفحة والإحصائيات العامة. استخدم مفتاحًا طويلًا عشوائيًا ولا تشاركه، ولا تفتح المنفذ على الإنترنت مباشرة (استخدم النفق فقط)، وأوقف النفق (Ctrl+C) عند الانتهاء. أثناء اختبار التحميل الكبير راقب البطارية والحرارة.

## أدوات الاختبار (Python، بدون مكتبات)
على Termux: `pkg install -y python`. ثم، لسيرفرك أنت فقط:
```bash
API_KEY="المفتاح" python3 tools/loadtest.py http://localhost:3000 -n 200 -c 20 --delay 100
```
يطبع أكواد الحالة وتوزيع الأزمنة (min / avg / p95 / max) وعدد الطلبات في الثانية.

بوت تيليجرام (اختياري): أنشئ بوتًا من @BotFather بأمر `/newbot` وخذ التوكن، ثم:
```bash
export BOT_TOKEN="التوكن" LAB_URL="http://localhost:3000" API_KEY="المفتاح"
python3 tools/telegram_bot.py        # أرسل /id للبوت لتعرف رقمك
export OWNER_ID="رقمك"; python3 tools/telegram_bot.py   # الأوامر: /ping  /load 100 10
```
التوكن يُقرأ من البيئة فقط ولا يُحفظ في الريبو. البوت يتجاهل أي حساب غير `OWNER_ID`.
