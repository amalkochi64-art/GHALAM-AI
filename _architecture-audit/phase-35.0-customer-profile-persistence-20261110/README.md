# GHALAM-AI

پلتفرم اتوماسیون کسب‌وکار «قلم» با هستهٔ TypeScript برای پردازش درخواست‌های فروش، محصولات، دانش و زمینهٔ tenant.

## پیش‌نیازها

- Node.js نسخهٔ ۱۸ یا بالاتر
- npm

## نصب و اجرا

از ریشهٔ مخزن:

```powershell
npm install
$env:JWT_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
npm run dev
```

سرور API روی پورت `3000` اجرا می‌شود. سرور API و فرمان migration فایل `.env` ریشهٔ پروژه را با dotenv بارگذاری می‌کنند؛ ابزارهای تست و اسکریپت‌های مستقل به‌طور خودکار آن را بارگذاری نمی‌کنند. برای پایگاه‌دادهٔ محلی، `.env.example` را به `.env` کپی کنید، `POSTGRES_PASSWORD` و `JWT_SECRET` را با مقادیر تصادفی جایگزین کنید، سپس `docker compose up -d postgres` و `npm run db:migrate` را اجرا کنید. کلید تولیدشده را محرمانه نگه دارید و برای محیط واقعی از secret manager استفاده کنید.

برای ساخت TypeScript و اجرای بررسی سیستمی موجود:

```powershell
npm run build
npm test
```

## API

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

### دانش RAG

- `POST /api/rag/query` با بدنهٔ `{"query":"..."}` دانش همان tenant را بازیابی می‌کند.
- `POST /api/rag/knowledge` با بدنهٔ `{"id":"...","text":"..."}` دانش اضافه می‌کند و به نقش `inventory` یا `admin` نیاز دارد.
- با `DATABASE_URL`، اسناد و embeddingهای فعلی در PostgreSQL نگهداری می‌شوند؛ بدون آن در حافظه هستند.
### تأییدها

- `GET /api/approvals` برای نقش `sales` یا `admin` در tenant توکن، فهرست تأییدها را می‌دهد.
- `POST /api/approvals/:id/approve` فقط برای `admin` است؛ شناسهٔ admin و زمان تأیید در رکورد ذخیره می‌شود.
- شناسهٔ تأیید در tenant دیگر پاسخ پیدا نمی‌کند.
### مدیریت کاتالوگ محصول

- `GET /api/products` و `GET /api/products/:id` فقط داده‌های tenant موجود در claim توکن را برمی‌گردانند.
- `POST /api/products`، `PUT /api/products/:id` و `DELETE /api/products/:id` نیازمند نقش امضاشدهٔ `inventory` یا `admin` هستند. tenant از JWT گرفته می‌شود و tenant ارسالی در بدنه نادیده گرفته می‌شود.
- ایجاد محصول با بدنهٔ JSON شامل `id`، `name`، `category`، `price`، `stock` و `features` انجام می‌شود.
## وضعیت داده

وقتی `DATABASE_URL` تنظیم باشد، کاتالوگ محصولات و لیدهای فروش API در PostgreSQL ذخیره می‌شوند؛ بدون آن، حالت توسعه از حافظه استفاده می‌کند و داده با راه‌اندازی مجدد از بین می‌رود. صف تأیید هم با `DATABASE_URL` در PostgreSQL نگهداری و ممیزی می‌شود. حافظهٔ گفتگو، دانش RAG و پروفایل مشتری هنوز در حافظه‌اند. دو محصول نمونه فقط بیرون از محیط `production` بارگذاری می‌شوند و با `isSample` مشخص‌اند؛ قیمت و موجودی آن‌ها دادهٔ واقعی فروشگاه نیست. برای استفادهٔ عملی، اتصال پایدار به کاتالوگ واقعی و پایگاه‌داده لازم است.

فایل `.env.example` فهرست تنظیمات زیرساختی نمونه را دارد؛ تنظیمات پایگاه‌داده، Redis و سرویس هوش مصنوعی هنوز به‌معنای اتصال فعال آن سرویس‌ها در مسیر API نیست.
