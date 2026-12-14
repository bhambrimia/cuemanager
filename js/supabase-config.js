/* Cloud settings. Leave both values empty to run in local mode (data stays in this browser).
   To use the shared Supabase database, paste your project's values from:
   Supabase dashboard -> Project Settings -> API.
   The anon (public) key is designed to be visible in the web page; security comes from the database rules
   in supabase/schema.sql. NEVER put the service_role key here. */
window.CUEMANAGER_CONFIG = window.CUEMANAGER_CONFIG || {
  supabaseUrl: 'https://chtophvuxtppjjdagptc.supabase.co',      // e.g. 'https://abcdefghijkl.supabase.co'
  supabaseAnonKey: 'sb_publishable_zRnVjJKASg6SPFXhU6SB2Q_oF8mVSw-',  // the long key labelled "anon" / "public" Using the new publishable key instead
};
