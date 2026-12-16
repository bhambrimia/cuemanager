"""Cloud-mode browser test using an in-browser Supabase stand-in (tests/mock-supabase.js).

    python tests/e2e_cloud.py

It checks the app's cloud code: first-time setup, sign-in, shared data between two "devices",
roles, server-side refusals being reported and rolled back, the closed-day lock, user creation,
and backup/restore. It does NOT test the real SQL rules: see docs/SUPABASE_SETUP.md ("Verify your project").
"""
import os, sys, json, threading, http.server, socketserver
from playwright.sync_api import sync_playwright

root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..'))
os.chdir(root)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(('127.0.0.1', 0), Q); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
STUB = "window.Chart=class{constructor(c){this.c=c}destroy(){}};Chart.defaults={};"
MOCK = open('tests/mock-supabase.js').read()
CONFIG = "window.CUEMANAGER_CONFIG={supabaseUrl:'https://mock.supabase.co',supabaseAnonKey:'mock-key'};"
R = {}; errs = []

def device(ctx):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'http://127.0.0.1:{port}/index.html'); pg.wait_for_timeout(500)
    return pg

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 1300, 'height': 900})
    ctx.route('**/chart.umd.min.js', lambda r: r.fulfill(body=STUB, content_type='text/javascript'))
    ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='text/javascript'))
    ctx.add_init_script(CONFIG)
    A = device(ctx)
    body = lambda pg: pg.inner_text('body')
    def nav(pg, t): pg.click(f'nav a:has-text("{t}")'); pg.wait_for_timeout(150)
    def fill(pg, form):
        for k, v in form.items():
            el = pg.locator(f'#modal [name={k}]')
            el.select_option(v) if el.evaluate('e=>e.tagName') == 'SELECT' else el.fill(str(v))
    mockdb = lambda pg: pg.evaluate("JSON.parse(localStorage.getItem('mock_supabase'))")
    settle = lambda pg: pg.wait_for_function('cloudPending===0', timeout=5000)

    # 1 first-time setup creates the administrator
    R['setup_screen'] = 'Create administrator' in body(A) and 'Email' in body(A)
    A.click('text=Sign in'); A.wait_for_timeout(150)
    R['setup_screen_has_signin_escape'] = 'Create administrator' not in body(A) and 'Create an account' in body(A) and A.locator('input[name=name]').count() == 0
    A.reload(); A.wait_for_timeout(500)
    R['setup_screen_back_after_reload'] = 'Create administrator' in body(A)
    A.fill('input[name=name]', 'Owner'); A.fill('input[name=email]', 'owner@club.test'); A.fill('input[name=pw]', 'secret1'); A.fill('input[name=pw2]', 'secret1')
    A.click('form button.pr'); A.wait_for_timeout(600)
    R['admin_in'] = A.evaluate("[currentUser.role, db.st.name, cloudPhase]") == ['admin', 'Mock Club', 'ready']

    # 2 data written by the admin reaches the database with correct column mapping
    nav(A, 'Sales'); A.click('text=+ Add sale'); fill(A, {'desc': 'Tea', 'qty': 2, 'amt': 120, 'pm': 'Split', 'Cash': 70, 'UPI': 50}); A.click('#modal button.pr'); settle(A)
    row = [r for r in mockdb(A)['t']['sales'] if r['description'] == 'Tea'][0]
    R['sale_saved_mapped'] = [row['amount'], row['category'], row['pays'], row['qty'], row['created_by'] == A.evaluate('currentUser.id')] == [120, 'Beverage sales', [{'m': 'Cash', 'a': 70}, {'m': 'UPI', 'a': 50}], 2, True]
    nav(A, 'Expenses'); A.click('text=+ Add expense'); fill(A, {'cat': 'Beverage purchases', 'desc': 'Stock', 'amt': 300, 'pm': 'Cash'}); A.click('#modal button.pr'); settle(A)
    R['expense_saved'] = any(r['description'] == 'Stock' and r['amount'] == 300 for r in mockdb(A)['t']['expenses'])
    nav(A, 'Tables'); A.locator('button:has-text("Start session")').first.click(); settle(A)
    R['running_session_saved'] = [s['end_time'] for s in mockdb(A)['t']['sessions']] in (['', None], [None], [''])
    A.locator('button:has-text("Stop session")').first.click(); fill(A, {'a': '10:00', 'b': '11:30', 'amt': 500, 'pm': 'Card'}); A.click('#modal button.pr'); settle(A)
    m = mockdb(A)['t']; sess = m['sessions'][0]
    R['session_ended_manual_amount'] = sess['amount'] == 500 and bool(sess['end_time'])
    R['server_made_linked_sale'] = any(s['id'] == 'ses-' + sess['id'] and s['amount'] == 500 and s['category'] == 'Snooker table sales' for s in m['sales'])
    R['linked_sale_not_sent_by_app'] = A.evaluate("Object.keys(cloudShadow.sales).every(id=>!id.startsWith('ses-'))")
    R['no_double_count'] = A.evaluate("sumAmounts(onDate(db.sales,today()).filter(s=>s.cat==='Snooker table sales'))") == 500

    # 3 administrator adds staff (account created, then activated)
    nav(A, 'Users'); A.click('text=+ Add user'); fill(A, {'name': 'Ravi', 'email': 'ravi@club.test', 'role': 'staff', 'pw': 'staff123'}); A.click('#modal button.pr'); A.wait_for_timeout(400)
    R['staff_created_active'] = any(x['email'] == 'ravi@club.test' and x['active'] and x['role'] == 'staff' for x in mockdb(A)['t']['profiles']) and A.evaluate("currentUser.role") == 'admin'

    # 4 second device: staff signs in and sees shared data
    B = device(ctx)
    R['login_screen_on_new_device'] = 'Sign in' in body(B) and 'Create administrator' not in body(B)
    B.fill('input[name=email]', 'ravi@club.test'); B.fill('input[name=pw]', 'wrong'); B.click('form button.pr'); B.wait_for_timeout(300)
    R['bad_password_rejected'] = 'Incorrect email or password' in body(B)
    B.fill('input[name=pw]', 'staff123'); B.click('form button.pr'); B.wait_for_timeout(600)
    R['staff_nav'] = [t.split('\n')[-1].strip() for t in B.locator('nav a').all_inner_texts()]
    nav(B, 'Sales')
    R['staff_sees_admin_data'] = 'Tea' in body(B)
    R['staff_has_no_reports_data'] = B.evaluate("[Object.keys(db.drafts).length, db.audit.every(a=>a.a==='Login'||a.a==='Logout'), db.users.length]") == [0, True, 1]

    # 5 staff adds a sale; admin sees it after refresh
    B.click('text=+ Add sale'); fill(B, {'desc': 'StaffTea', 'amt': 30, 'pm': 'Cash'}); B.click('#modal button.pr'); settle(B)
    A.evaluate("cloudReload().then(render)"); A.wait_for_timeout(300)
    R['admin_sees_staff_sale'] = A.evaluate("db.sales.some(s=>s.desc==='StaffTea')")
    R['staff_sale_owner_is_staff'] = A.evaluate("db.sales.find(s=>s.desc==='StaffTea').by") == B.evaluate("currentUser.id")

    # 6 server refuses an action the page tries to bypass: message shown, screen rolled back
    B.evaluate("db.sales=db.sales.filter(s=>s.desc!=='Tea'); saveDatabase()"); B.wait_for_timeout(700)
    R['server_refused_delete_rolled_back'] = 'not allowed' in body(B) and B.evaluate("db.sales.some(s=>s.desc==='Tea')")
    R['row_still_in_database'] = any(r['description'] == 'Tea' for r in mockdb(B)['t']['sales'])
    B.evaluate("db.sales.find(s=>s.desc==='Tea').amt=1; saveDatabase()"); B.wait_for_timeout(700)
    R['server_refused_edit_of_others'] = B.evaluate("db.sales.find(s=>s.desc==='Tea').amt") == 120

    # 7 administrator closes the day; the lock holds on the server too
    nav(A, 'Closing')
    a = A.locator('input[onchange*="\'actual\'"]'); a.fill('1000'); a.dispatch_event('change'); A.wait_for_timeout(300)
    A.click('text=Close business day'); A.click('text=Confirm & close day'); settle(A); A.wait_for_timeout(200)
    m = mockdb(A)['t']
    R['day_closed_in_database'] = [c['status'] for c in m['closes']] == ['closed'] and len(m['close_reports']) == 1 and m['close_reports'][0]['data']['actual'] == 1000
    B.evaluate("cloudReload().then(render)"); B.wait_for_timeout(300)
    nav(B, 'Sales'); B.click('text=+ Add sale'); fill(B, {'desc': 'Late', 'amt': 10, 'pm': 'Cash'}); B.click('#modal button.pr'); B.wait_for_timeout(200)
    R['page_blocks_closed_day'] = 'is closed' in body(B) and not any(r['description'] == 'Late' for r in mockdb(B)['t']['sales'])
    B.click('#modal button:has-text("Cancel")')
    B.evaluate("db.closes={}; db.sales.push({id:'x1',date:today(),cat:'Other income',desc:'Sneaky',amt:5,pm:'Cash'}); saveDatabase()"); B.wait_for_timeout(700)
    R['server_blocks_closed_day_even_if_page_bypassed'] = not any(r['description'] == 'Sneaky' for r in mockdb(B)['t']['sales']) and B.evaluate("!db.sales.some(s=>s.desc==='Sneaky')")
    R['staff_cannot_read_closing_reports'] = B.evaluate("db.closes[today()].status") == 'closed' and B.evaluate("db.closes[today()].snap===undefined")

    # 8 reopen then staff can work again
    A.evaluate("page='close';render()"); A.click('text=Reopen day'); fill(A, {'reason': 'Fix'}); A.click('#modal button.pr'); settle(A); A.wait_for_timeout(200)
    B.evaluate("cloudReload().then(render)"); B.wait_for_timeout(300)
    nav(B, 'Sales'); B.click('text=+ Add sale'); fill(B, {'desc': 'AfterReopen', 'amt': 10, 'pm': 'Cash'}); B.click('#modal button.pr'); settle(B)
    R['reopen_allows_edits'] = any(r['description'] == 'AfterReopen' for r in mockdb(B)['t']['sales'])

    # 9 inactive account cannot enter
    A.evaluate("supabase.createClient('u','k',{auth:{persistSession:false}}).auth.signUp({email:'stranger@x.test',password:'abcdef'}).then(()=>0)"); A.wait_for_timeout(200)
    C = device(ctx); C.fill('input[name=email]', 'stranger@x.test'); C.fill('input[name=pw]', 'abcdef'); C.click('form button.pr'); C.wait_for_timeout(600)
    R['inactive_account_blocked'] = 'not active yet' in body(C) and 'Sign in' in body(C)

    # 9b self sign-up with approval
    D = device(ctx)
    R['signup_link_shown'] = 'Create an account' in body(D)
    D.click('text=Create an account'); D.wait_for_timeout(150)
    R['signup_form_shown'] = 'Create account' in body(D) and 'Your name' in body(D)
    D.fill('input[name=name]', 'Newhire'); D.fill('input[name=email]', 'newhire@club.test'); D.fill('input[name=pw]', 'hire123'); D.fill('input[name=pw2]', 'hire123')
    D.click('form button.pr'); D.wait_for_timeout(500)
    R['signup_waits_for_approval'] = 'waiting' not in body(D) and 'approve it before you can sign in' in body(D) and 'Sign in' in body(D) and D.evaluate("currentUser===null")
    D.fill('input[name=email]', 'newhire@club.test'); D.fill('input[name=pw]', 'hire123'); D.click('form button.pr'); D.wait_for_timeout(600)
    R['unapproved_cannot_sign_in'] = 'not active yet' in body(D) and 'Sign in' in body(D)
    D.click('text=Create an account'); D.fill('input[name=name]', 'Dup'); D.fill('input[name=email]', 'newhire@club.test'); D.fill('input[name=pw]', 'hire123'); D.fill('input[name=pw2]', 'hire123'); D.click('form button.pr'); D.wait_for_timeout(300)
    R['duplicate_signup_rejected'] = 'already registered' in body(D)
    A.evaluate("cloudReload().then(render)"); A.wait_for_timeout(300); A.evaluate("page='dash';render()")
    R['admin_sees_pending_banner'] = 'waiting for approval' in body(A)
    nav(A, 'Users'); A.locator('tr:has-text("newhire@club.test") button:has-text("Approve")').click(); A.wait_for_timeout(500)
    R['approved_in_database'] = any(x['email'] == 'newhire@club.test' and x['active'] and x['role'] == 'staff' for x in mockdb(A)['t']['profiles'])
    D.reload(); D.wait_for_timeout(500); D.fill('input[name=email]', 'newhire@club.test'); D.fill('input[name=pw]', 'hire123'); D.click('form button.pr'); D.wait_for_timeout(700)
    R['approved_user_signs_in_as_staff'] = D.evaluate("[currentUser.role, cloudPhase]") == ['staff', 'ready']
    D.close()

    # 10 admin backup and restore into the shared database
    A.evaluate("page='settings';render()")
    A.evaluate("db.sales.push({id:'tmp1',date:'2020-01-01',cat:'Other income',desc:'TEMP',amt:7,pm:'Cash'}); saveDatabase()"); settle(A)
    backup = A.evaluate("backupText()")
    open('/tmp/cloud-backup.json', 'w').write(backup)
    A.evaluate("db.sales=db.sales.filter(s=>s.desc!=='TEMP'); saveDatabase()"); settle(A)
    A.evaluate("db.sales.push({id:'tmp2',date:'2020-01-02',cat:'Other income',desc:'EXTRA',amt:9,pm:'Cash'}); saveDatabase()"); settle(A)
    A.set_input_files('#restore-file', '/tmp/cloud-backup.json'); A.wait_for_timeout(300)
    R['cloud_restore_review_no_user_option'] = 'Restore this backup' in body(A) and 'including user accounts' not in body(A)
    A.click('text=Replace my data'); A.wait_for_timeout(700)
    m = mockdb(A)['t']
    R['restore_replaced_shared_data'] = any(s['description'] == 'TEMP' for s in m['sales']) and not any(s['description'] == 'EXTRA' for s in m['sales'])
    R['restore_regenerated_session_sale'] = any(s['id'].startswith('ses-') for s in m['sales']) and len(m['sessions']) == 1
    R['restore_kept_accounts'] = len(mockdb(A)['t']['profiles']) >= 3 and A.evaluate("currentUser.role") == 'admin'

    # 11 audit log: server entries visible to admin, login recorded
    A.evaluate("cloudReload()"); A.wait_for_timeout(300)
    acts = A.evaluate("db.audit.map(a=>a.a)")
    R['audit_has_server_entries'] = any('sales' in x for x in acts) and 'Login' in acts

    # 12 staff device cannot open admin pages
    B.evaluate("page='reports';render()")
    R['staff_blocked_from_reports'] = 'Financial Reports' not in body(B)

    # 13 sign out returns to login and clears data
    nav(A, 'Log out'); A.wait_for_timeout(400)
    R['logout_clears'] = 'Sign in' in body(A) and A.evaluate("db===null && currentUser===null")
    b.close()

R['js_errors'] = errs
print(json.dumps(R, indent=1, ensure_ascii=False))
bad = [k for k, v in R.items() if k not in ('staff_nav', 'js_errors') and v is not True]
if R['staff_nav'] != ['Sales', 'Tables', 'Expenses', 'Password', 'Log out']: bad.append('staff_nav')
if errs: bad.append('js_errors')
print('\nPASS' if not bad else 'FAIL: ' + ', '.join(bad)); sys.exit(1 if bad else 0)
