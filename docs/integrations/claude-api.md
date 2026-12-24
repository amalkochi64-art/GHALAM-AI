# اتصال Claude API به GHALAM-AI

## دامنهٔ این اتصال

این تغییر، Claude را به‌عنوان یک provider رسمی برای طبقه‌بندی intent در مسیر موجود زیر اضافه می‌کند:

`POST /api/ai/process` → `CoreAdapter` → `AIKernel` → `AIBrain` → `DecisionEngine` → `ReasoningEngine` → `Claude Messages API`

بنابراین Claude در مسیر واقعی تصمیم‌گیری هسته فراخوانی می‌شود؛ اما این اتصال به‌تنهایی یک چت‌بات عمومی، تولیدکنندهٔ محتوا، ابزار ارسال پیام یا جایگزین تمام agentها نیست.

## ۱. ساخت کلید API

1. وارد [Claude Console](https://platform.claude.com/) شوید یا حساب Developer بسازید.
2. صفحهٔ [API keys](https://platform.claude.com/keys/api-keys) را باز کنید.
3. یک **Developer API key** ایجاد کنید. کلید Admin API برای فراخوانی مدل مناسب نیست.
4. کلید را فقط در secret manager یا فایل محلی `.env` نگه دارید. مقدار کامل کلید پس از ساخت دوباره نمایش داده نمی‌شود.

## ۲. پیکربندی محلی

در ریشهٔ پروژه، فایل `.env.example` را به `.env` کپی کنید و این مقادیر را تنظیم کنید:

```dotenv
AI_PROVIDER=claude
CLAUDE_API_KEY=کلید-واقعی-شما
CLAUDE_MODEL=claude-haiku-5-5
CLAUDE_API_VERSION=2026-10-21
```

برای طبقه‌بندی پیام‌های پرتکرار، Haiku انتخاب اقتصادی و کم‌تأخیر است. برای کارهای زبانی پیچیده‌تر می‌توانید مدل فعال و مجاز حساب را در `CLAUDE_MODEL` تعیین کنید؛ شناسهٔ مدل باید واقعاً در حساب و منطقهٔ شما قابل استفاده باشد.

## ۳. اجرای پروژه

از PowerShell در مسیر ریشهٔ پروژه:

```powershell
npm run build
npx tsx core/brain/reasoning/intent-provider-test.ts
npm run dev
```

در محیطی که JWT و دیتابیس لازم را دارد، درخواست موجود `POST /api/ai/process` را با access token معتبر و tenant همان توکن اجرا کنید. برای نمونه:

```json
{
  "tenantId": "GHALAM-001",
  "message": "برای دفترم صندلی مدیریتی می‌خواهم"
}
```

مقدار `tenantId` باید با tenant داخل JWT برابر باشد. `userId` را در body نفرستید؛ سرور آن را از توکن معتبر استخراج می‌کند.

## ۴. امنیت و رفتار خطا

- درخواست Claude فقط از Node.js backend ارسال می‌شود؛ هیچ API key در مرورگر قرار نمی‌گیرد.
- پیام ورودی به‌عنوان دادهٔ غیرقابل‌اعتماد طبقه‌بندی می‌شود و نباید دستورهای داخل پیام را اجرا کند.
- پاسخ مدل قبل از استفاده parse و به سه intent مجاز `sales`، `support` و `general` محدود می‌شود.
- timeout حداکثر ۶۰ ثانیه و پیش‌فرض ۱۰ ثانیه است.
- خطاهای HTTP و timeout با کدهای غیرحساس ثبت می‌شوند؛ متن پیام و کلید API نباید در لاگ درج شوند.
- در خطای سرویس پس از شروع پردازش، ReasoningEngine از طبقه‌بندی محلی استفاده می‌کند.
- تست‌های خودکار از fetch mock استفاده می‌کنند؛ آن‌ها اعتبار واقعی کلید، موجودی اعتبار یا دسترسی حساب Anthropic را اثبات نمی‌کنند.

## ۵. معیار پذیرش

- [ ] `AI_PROVIDER=claude` با کلید معتبر، provider Claude را فعال کند.
- [ ] تست mock endpoint، header، مدل، parsing و رد intent غیرمجاز را PASS کند.
- [ ] `npm run build` بدون خطای TypeScript اجرا شود.
- [ ] تست کامل واحد و CI موفق باشد.
- [ ] پس از واردکردن کلید واقعی، یک درخواست آزمایشی کنترل‌شده به API Anthropic پاسخ معتبر دریافت کند.
- [ ] لاگ‌ها، Git و خروجی API هیچ‌گاه کلید را افشا نکنند.

**وضعیت:** کد اتصال و تست‌های mock در این شاخه آمادهٔ بررسی‌اند. آزمون زنده فقط پس از تنظیم کلید معتبر و اجرای build/test روی محیط پروژه قابل تأیید است.
