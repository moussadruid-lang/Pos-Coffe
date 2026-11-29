# دليل نشر «نُظم POS SaaS» (Supabase + Cloudflare Pages)

تم بناء التطبيق ليعمل بنظام **Offline-First** (IndexedDB + PWA Workbox) مع مزامنة سحابية آمنة عبر **Supabase** واستضافة مجانية على **Cloudflare Pages**.

---

## 1) تجهيز قاعدة بيانات Supabase

1. أنشئ مشروعاً جديداً على [Supabase](https://supabase.com).
2. من لوحة **SQL Editor** نفّذ الملف الكامل:
   - `supabase/migrations/001_schema_rls_rpc.sql`
   (ينشئ الجداول، الفهارس، دوال RPC الذرية `process_pos_sale` و`process_credit_note` و`submit_public_qr_order` و`submit_public_waiter_call` و`get_public_menu_bundle`، سياسات RLS الخالية من Recursion، حاوية التخزين `tenant-assets`، وخطة التسعير `plan_matrix`).
3. فعّل **Realtime** من Database → Replication للجداول التشغيلية:
   - `orders`, `kds_tickets`, `qr_pending_orders`, `waiter_calls`
4. من **Connect** أو **Project Settings → API** انسخ:
   - `Project URL` (`VITE_SUPABASE_URL`)
   - `Publishable key` (`VITE_SUPABASE_PUBLISHABLE_KEY` — أو `VITE_SUPABASE_ANON_KEY` للمفاتيح القديمة)
5. *(اختياري لدخول المالك/الفريق)*: أنشئ مستخدم Auth أول (أو فعّل تسجيل الدخول بالبريد/الربط الداخلي)، وفي حال ربط مالك المنصة العام أضف `{ "role": "super_admin" }` في `app_metadata`.

---

## 2) النشر المجاني على Cloudflare Pages

1. ارفع المشروع إلى مستودع GitHub / GitLab (أو عبر Wrangler CLI).
2. من **Cloudflare Dashboard → Workers & Pages → Create → Pages**:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. أضف متغيرات البيئة في **Settings → Environment variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` *(أو `VITE_SUPABASE_ANON_KEY`)*
4. يتم دعم مسارات SPA تلقائياً (`/pos`, `/m/:slug`, `/kds-screen/:slug`, `/tv-pager/:slug`, إلخ) عبر الملف المنسوخ إلى المخرجات:
   - `public/_redirects` → `dist/_redirects` (ونسخة مرجعية في `cloudflare/_redirects`).

---

## 3) منع توقف Supabase المجاني (Keep-Alive Cron Worker)

يوقف Supabase المشاريع المجانية تلقائياً بعد **7 أيام من الخمول**. لمنع ذلك تلقائياً:

1. انتقل لمجلد `cloudflare/`:
   ```bash
   cd cloudflare
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_PUBLISHABLE_KEY
   # أو SUPABASE_ANON_KEY
   npx wrangler deploy
   ```
2. يقوم `cloudflare/keepalive-worker.js` حسب جدول `cloudflare/wrangler.toml` (`0 3 */4 * *`) بتنفيذ استعلام خفيف على `/rest/v1/plan_matrix?select=plan_id&limit=1` كل 4 أيام.

---

## 4) الربط المباشر مع طابعات الكاشير الحرارية (ESC/POS)

- **WebUSB / WebSerial**: افتح شاشة **السحابة و ZATCA** ← تبويب **طباعة ESC/POS** من متصفح Chrome أو Edge على رابط HTTPS (أو localhost).
- **طابعات الشبكة LAN (TCP Port 9100)**: شغّل سكربت جسر Node.js المضمّن داخل شاشة ESC/POS على جهاز الكاشير المحلي.
