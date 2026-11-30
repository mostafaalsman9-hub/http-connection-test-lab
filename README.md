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
