SKY VIEW FITNESS POINT - MEMBER CREATION FIX

Replace these files:
1. index.html
2. app.js

Supabase Edge Function:
3. Open Supabase Dashboard > Edge Functions > member-auth > Code.
   Replace its index.ts with member-auth-index.ts from this ZIP and Deploy.

Do NOT replace config.js. Keep your existing Supabase URL and publishable key.
Do NOT put the service_role key in config.js or browser files.

Member IDs are generated as SVFP001, SVFP002, etc. The Edge Function checks existing profiles before choosing the next number.
Existing members are not deleted or changed.

After deployment, open the app with ?v=20261216-4 and log in as Admin again.
Test by creating one member with a full name and exactly 4-digit PIN.
The new ID should appear after a successful server response.

Important:
- The Edge Function requires SUPABASE_SERVICE_ROLE_KEY configured as a Supabase secret (normally already configured for deployed Edge Functions).
- If two admins create members at exactly the same time, sequential ID generation can collide; retry after the first save.
- This patch does not implement server-side 7-day membership enforcement.
