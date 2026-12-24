# GHALAM-AI

پلتفرم اتوماسیون کسب‌وکار «قلم» با هستهٔ TypeScript برای پردازش درخواست‌های فروش، محصولات، دانش و زمینهٔ tenant.

## پیش‌نیازها

- Node.js نسخهٔ ۲۲٫۱۶ یا بالاتر (برای پشتیبانی از node:sqlite و صف آفلاین پایدار)
- npm

## نصب و اجرا

از ریشهٔ مخزن:

```powershell
npm install
$env:JWT_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
npm run dev
```

سرور API روی پورت `3000` اجرا می‌شود. سرور API و فرمان migration فایل `.env` ریشهٔ پروژه را با dotenv بارگذاری می‌کنند؛ ابزارهای تست و اسکریپت‌های مستقل به‌طور خودکار آن را بارگذاری نمی‌کنند. برای پایگاه‌دادهٔ محلی، `.env.example` را به `.env` کپی کنید، `POSTGRES_PASSWORD` و `JWT_SECRET` را با مقادیر تصادفی جایگزین کنید، سپس `docker compose up -d postgres` و `npm run db:migrate` را اجرا کنید. کلید تولیدشده را محرمانه نگه دارید و برای محیط واقعی از secret manager استفاده کنید.

برای ساخت TypeScript و اجرای بررسی کامل:

```powershell
npm run build
npm test
npm run verify -- --postgres
```

فرمان آخر علاوه بر build و تست‌های واحد، migrationها و تست‌های یکپارچهٔ PostgreSQL شامل چرخهٔ مالی، HR و داشبورد مدیریتی را اجرا می‌کند. فقط از پایگاه‌دادهٔ اختصاصی تست استفاده کنید؛ آن را به دیتابیس عملیاتی وصل نکنید.

### اجرای کانتینری

برای اجرای API و PostgreSQL با Docker Compose:

```powershell
Copy-Item .env.docker.example .env
# مقادیر POSTGRES_PASSWORD و DATABASE_URL و JWT_SECRET را با مقادیر تصادفی واقعی جایگزین کنید.
docker compose config
docker compose up -d --build
docker compose ps
```

در فایل .env مخصوص Compose، میزبان داخل DATABASE_URL باید `postgres` باشد، نه `localhost`. برای جلوگیری از مشکل encoding، یک رمز تصادفی hexadecimal برای PostgreSQL انتخاب کنید. پورت‌های API و PostgreSQL فقط روی loopback میزبان منتشر می‌شوند؛ برای دسترسی اینترنتی، reverse proxy با TLS و کنترل‌های شبکه را جداگانه پیکربندی کنید. دادهٔ PostgreSQL و صف آفلاین در volumeهای پایدار نگهداری می‌شوند.

وضعیت API پس از بالا آمدن:

```http
GET /health/ready
```

GitHub Actions در هر push و pull request همین build و test را با Node.js 22 اجرا می‌کند.
در CI، تست یکپارچهٔ PostgreSQL نیز با سرویس موقت PostgreSQL 16 اجرا می‌شود؛ برای اجرای محلی آن، PostgreSQL را راه‌اندازی و `DATABASE_URL` را تنظیم کنید، سپس `npm run test:database` را اجرا کنید. این تست از شناسه‌های تصادفی استفاده می‌کند و فقط داده‌های tenant آزمایشی خودش را پاک می‌کند.

## مدل هوش مصنوعی

- ارائه‌دهنده از طریق `AI_PROVIDER` انتخاب می‌شود: `gemini`، `claude`، `openai` یا `local`. مقدار نمونه همچنان `gemini` است تا رفتار فعلی پروژه بدون تغییر بماند.
- برای Claude، مقدار `AI_PROVIDER=claude`، کلید Developer API معتبر در `CLAUDE_API_KEY` و در صورت نیاز شناسهٔ مدل در `CLAUDE_MODEL` را در فایل محلی `.env` یا secret manager سرور تنظیم کنید. مدل پیش‌فرض `claude-haiku-5-5` برای طبقه‌بندی پرتکرار و کم‌تأخیر انتخاب شده است.
- اتصال Claude از Messages API رسمی در `https://api.anthropic.com/v1/messages` و نسخهٔ API `2026-10-21` استفاده می‌کند. در صورت تغییر قرارداد API، مقدار `CLAUDE_API_VERSION` قابل تنظیم است.
- برای دریافت کلید، در [Claude Console](https://platform.claude.com/keys/api-keys) یک **Developer API key** بسازید؛ Admin API key برای فراخوانی مدل نیست. کلید کامل فقط هنگام ساخت نمایش داده می‌شود.
- برای Gemini، مقدار واقعی `GEMINI_API_KEY` و در صورت نیاز `GEMINI_MODEL` را تنظیم کنید؛ مدل پیش‌فرض نمونه `gemini-2.5-flash` است.
- برای OpenAI، `AI_PROVIDER=openai`، کلید معتبر `OPENAI_API_KEY` و شناسهٔ مدل پشتیبانی‌شده در `OPENAI_MODEL` را تنظیم کنید.
- `AI_PROVIDER=local` طبقه‌بندی محلی را بدون فراخوانی سرویس بیرونی فعال می‌کند. خطای سرویس انتخاب‌شده در زمان پردازش به classifier محلی fallback می‌کند؛ انتخاب صریح Claude بدون کلید معتبر در زمان ساخت provider خطای پیکربندی می‌دهد.
- اتصال Claude در این مرحله به مسیر واقعی تصمیم‌گیری هسته متصل است و **طبقه‌بندی intent** را انجام می‌دهد؛ این تغییر به‌تنهایی قابلیت تولید متن عمومی، مدیریت مکالمهٔ کامل، ارسال پیام شبکه‌های اجتماعی یا ابزارهای agent را به Claude منتقل نمی‌کند.
- کلیدها فقط در محیط سرور نگهداری شوند؛ آن‌ها را در کد، Git، مرورگر، لاگ یا پیام‌های کاربر قرار ندهید. تست provider از پاسخ mock استفاده می‌کند و جایگزین آزمون با کلید واقعی و اعتبار حساب Anthropic نیست.
## API

### داشبورد مدیریتی

- `GET /api/dashboard/executive` شاخص‌های عملیاتی، فروش و خرید، ماندهٔ فاکتورها، پرداخت‌ها، موجودی، کارکنان فعال و کنترل توازن اسناد را از PostgreSQL می‌خواند.
- پارامترهای اختیاری `from=YYYY-MM-DD` و `to=YYYY-MM-DD` بازهٔ گزارش را مشخص می‌کنند؛ حداکثر بازه ۳۶۶ روز است.
- ارقام مالی به تفکیک ارز برگردانده می‌شوند تا ارزهای مختلف با هم جمع نشوند.
- دسترسی به این گزارش برای نقش `accounting` و `admin` محدود شده است و هر خواندن در Audit ثبت می‌شود.

### سلامت سرویس

```http
GET /health
```

### پردازش درخواست هسته

```http
POST /api/ai/process
Content-Type: application/json
Authorization: Bearer <ACCESS_TOKEN>
```

نمونهٔ بدنه:

```json
{
  "tenantId": "GHALAM-001",
  "intent": "sales",
  "message": "برای دفترم صندلی مدیریتی می‌خواهم"
}
```

درخواست باید JWT معتبر با امضای `HS256` داشته باشد. توکن باید شامل `iss: "ghalam-ai"`، `aud: "ghalam-ai-api"`، `sub`، `tenantId` و `exp` باشد. در صورت وجود `nbf`، زمان آن نیز بررسی می‌شود. برای عمل `CREATE_OFFER`، claim امضاشدهٔ `roles` باید شامل `sales` یا `admin` باشد؛ نقش‌های ناشناخته باعث رد توکن می‌شوند. claim نقش اختیاری است و در نبود آن، درخواست‌های عادی مجاز می‌مانند اما ساخت پیشنهاد رد می‌شود. `tenantId` بدنه باید با tenant توکن برابر باشد. شناسهٔ کاربر از claim `sub` گرفته می‌شود و ارسال `userId` در بدنه پذیرفته نمی‌شود. صدور توکن در این مخزن پیاده‌سازی نشده است؛ توکن باید توسط سرویس هویت مورداعتماد صادر و با همان کلید امضا شود.

خطاهای ورودی با پاسخ JSON و کدهای HTTP `400`، `401`، `403`، `413` و `415` برگردانده می‌شوند. اگر کلید JWT تنظیم نشده یا کمتر از ۳۲ بایت باشد، مسیر پردازش با `503` بسته می‌ماند.

## ساختار اصلی

- `apps/api`: سرور Express، اعتبارسنجی درخواست و بررسی JWT
- `agents/sales-agent`: اجرای عامل فروش
- `core/brain`، `core/kernel` و `core/orchestrator`: پردازش و هماهنگی درخواست‌ها
- `core/product`: کاتالوگ، جست‌وجو، فیلتر و پیشنهاد محصول
- `core/rag`: بازیابی دانش
- `core/tenant` و `core/identity`: زمینه و هویت tenant

### پروندهٔ مشتری

- `GET /api/customers` و `GET /api/customers/:id` اطلاعات تماس را فقط برای نقش `sales` یا `admin` و در tenant توکن نشان می‌دهند.
- `POST /api/customers` با همان نقش‌ها پرونده می‌سازد؛ شناسه را سرور تولید می‌کند و `email` را کوچک‌حرف می‌کند.
- در صورت تنظیم `DATABASE_URL`، پرونده‌ها در PostgreSQL ذخیره می‌شوند.

### قیف فروش و سرنخ‌ها
- `GET /api/sales/leads` فهرست سرنخ‌های همان tenant را فقط برای نقش `sales` یا `admin` برمی‌گرداند.
- `POST /api/sales/leads` با `customerId` و `value` سرنخ می‌سازد؛ مشتری باید از قبل در همان tenant وجود داشته باشد. شناسه، tenant و مرحلهٔ اولیه (`new`) را سرور تعیین می‌کند.
- `PATCH /api/sales/leads/:id/stage` مرحله را با کنترل گردش کار تغییر می‌دهد: `new → qualified → proposal → negotiation → won/lost`. مرحله‌های نهایی `won` و `lost` قابل بازگشایی نیستند.
- ایجاد و تغییر مرحله در ردپای Audit ثبت می‌شود؛ درخواست خارج از tenant، نقش غیرمجاز یا انتقال مرحلهٔ نامعتبر رد می‌شود.
- بدون `DATABASE_URL`، ذخیره‌سازی سرنخ‌ها فقط حافظه‌ای و مناسب توسعه/تست است؛ برای دادهٔ پایدار باید PostgreSQL متصل و migrationها اجرا شوند.
### دانش RAG

- `POST /api/rag/query` با بدنهٔ `{"query":"..."}` دانش همان tenant را بازیابی می‌کند.
- `POST /api/rag/knowledge` با بدنهٔ `{"id":"...","text":"..."}` دانش اضافه می‌کند و به نقش `inventory` یا `admin` نیاز دارد.
- با `DATABASE_URL`، اسناد و embeddingهای فعلی در PostgreSQL نگهداری می‌شوند؛ بدون آن در حافظه هستند.
### تأییدها

- `GET /api/approvals` برای نقش `sales` یا `admin` در tenant توکن، فهرست تأییدها را می‌دهد.
- `POST /api/approvals/:id/approve` فقط برای `admin` است؛ شناسهٔ admin و زمان تأیید در رکورد ذخیره می‌شود.
- شناسهٔ تأیید در tenant دیگر پاسخ پیدا نمی‌کند.

### ردپای ممیزی AI

- درخواست معتبر `POST /api/ai/process` پیش از اجرا رویداد `STARTED` ثبت می‌کند و پس از آن نتیجهٔ `SUCCEEDED` یا `FAILED` را به‌صورت رکورد جداگانه می‌نویسد.
- تغییرهای API برای کاتالوگ محصول، تأیید، دانش RAG و پروندهٔ مشتری و نیز ردهای RBAC هم با رویداد شروع و نتیجه یا رویداد رد مجوز ثبت می‌شوند.
- جزئیات ممیزی شامل actor، tenant، intent، طول پیام و کد کلی خطاست؛ متن پیام و اطلاعات payload ثبت نمی‌شود.
- `GET /api/audit?limit=100` فقط برای `admin` است و tenant را از JWT می‌گیرد؛ اندازهٔ صفحه بین ۱ تا ۵۰۰ است.
- با `DATABASE_URL` رویدادها در جدول append-only کاربردی `audit_events` با migration نسخهٔ ۴ ذخیره می‌شوند؛ در توسعهٔ بدون PostgreSQL فقط تا زمان خاموش‌شدن پردازش در حافظه می‌مانند.
### مدیریت کاتالوگ محصول

- `GET /api/products` و `GET /api/products/:id` فقط داده‌های tenant موجود در claim توکن را برمی‌گردانند.
- `POST /api/products`، `PUT /api/products/:id` و `DELETE /api/products/:id` نیازمند نقش امضاشدهٔ `inventory` یا `admin` هستند. tenant از JWT گرفته می‌شود و tenant ارسالی در بدنه نادیده گرفته می‌شود.
- ایجاد محصول با بدنهٔ JSON شامل `id`، `name`، `category`، `price`، `stock` و `features` انجام می‌شود.
- تغییر موجودی فقط از `POST /api/products/:id/stock-movements` با نقش `inventory` یا `admin` انجام می‌شود؛ بدنهٔ نمونه `{"type":"receive","quantity":5,"reason":"رسید انبار"}` یا `{"type":"issue","quantity":2,"reason":"ارسال سفارش"}` است.
- `GET /api/products/:id/stock-movements?limit=100` تاریخچهٔ همان محصول را در tenant احرازشده برمی‌گرداند؛ سقف هر صفحه ۵۰۰ مورد است و فقط نقش `inventory` یا `admin` اجازه دارد.
- هر درخواست تغییر موجودی باید `Idempotency-Key` یکتا در header داشته باشد. تکرار همان کلید و همان عملیات نتیجهٔ قبلی را می‌دهد؛ استفادهٔ دوباره از کلید با عملیات متفاوت `409` می‌دهد. خروج موجودی بیشتر از موجودی فعلی نیز `409 INSUFFICIENT_STOCK` است.
- تغییر مستقیم `stock` از مسیر ویرایش محصول رد می‌شود. ثبت‌ها شامل actor، مقدار، علت، تغییر خالص و موجودی پس از عملیات هستند و در PostgreSQL با migration نسخهٔ ۵ نگهداری می‌شوند.
## وضعیت داده

وقتی `DATABASE_URL` تنظیم باشد، کاتالوگ محصولات و لیدهای فروش API در PostgreSQL ذخیره می‌شوند؛ بدون آن، حالت توسعه از حافظه استفاده می‌کند و داده با راه‌اندازی مجدد از بین می‌رود. صف تأیید هم با `DATABASE_URL` در PostgreSQL نگهداری و ممیزی می‌شود. حافظهٔ گفتگو، دانش RAG و پروندهٔ مشتری هم با `DATABASE_URL` در PostgreSQL ذخیره می‌شوند؛ بازیابی تاریخچهٔ هر کاربر محدودیت تعداد پیام ندارد. دو محصول نمونه فقط بیرون از محیط `production` بارگذاری می‌شوند و با `isSample` مشخص‌اند؛ قیمت و موجودی آن‌ها دادهٔ واقعی فروشگاه نیست. برای استفادهٔ عملی، اتصال پایدار به کاتالوگ واقعی و پایگاه‌داده لازم است.

### سلامت سرویس

- `GET /health/live` فقط زنده‌بودن فرایند API را اعلام می‌کند.
- `GET /health/ready` آمادگی را بررسی می‌کند؛ در production نبودن `DATABASE_URL` یا در دسترس نبودن PostgreSQL پاسخ `503` می‌دهد. در توسعهٔ بدون DB، آمادگی با ذخیره‌سازی موقت گزارش می‌شود.
- مسیرهای `/api/*` برای هر IP در هر دقیقه ۱۲۰ درخواست می‌پذیرند؛ پاسخ اضافه `429` و `Retry-After` می‌دهد. این شمارنده درون‌پردازه‌ای است و بین چند replica هماهنگ نمی‌شود.

### تاریخچهٔ مکالمه

- `GET /api/conversations` تاریخچهٔ کامل tenant و کاربرِ احرازشده را بدون سقف تعداد پیام برمی‌گرداند؛ شناسه از JWT گرفته می‌شود و query/body نمی‌تواند هویت را عوض کند.
- خواندن تاریخچه با تعداد پیام ثبت‌شده در audit ثبت می‌شود؛ متن پیام در رویداد audit ذخیره نمی‌شود.

فایل `.env.example` فهرست تنظیمات زیرساختی نمونه را دارد؛ تنظیمات پایگاه‌داده، Redis و سرویس هوش مصنوعی هنوز به‌معنای اتصال فعال آن سرویس‌ها در مسیر API نیست.
