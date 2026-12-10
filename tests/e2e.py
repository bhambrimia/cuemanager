"""End-to-end browser test for CueManager (migration, forms, permissions, closing flow, mobile layout).

Run from the repository root:
    pip install playwright && playwright install chromium
    python tests/e2e.py

Chart.js is replaced by a tiny stub so the test needs no internet access.
"""
import os,sys,json,threading,http.server,socketserver
from playwright.sync_api import sync_playwright
root=os.path.abspath(sys.argv[1] if len(sys.argv)>1 else os.path.join(os.path.dirname(__file__),'..'))
os.chdir(root)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=socketserver.TCPServer(('127.0.0.1',0),Q); port=srv.server_address[1]
threading.Thread(target=srv.serve_forever,daemon=True).start()
STUB="window.Chart=class{constructor(c){this.c=c}destroy(){}};Chart.defaults={};"

def sample_state():
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page()
        pg.route('**/chart.umd.min.js',lambda r:r.fulfill(body=STUB,content_type='text/javascript'))
        errors=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        pg.goto(f'http://127.0.0.1:{port}/index.html')
        try:
            pg.wait_for_function('localStorage.getItem("cuemanager_v1")',timeout=15000)  # app saves its demo data on first load
        except Exception:
            sys.exit('The app did not start. Run this from the repository root (the folder containing index.html). Page errors: '+(' | '.join(errors) or 'none'))
        data=json.loads(pg.evaluate('localStorage.getItem("cuemanager_v1")')); b.close(); return data
state=sample_state()
# build a v1-style saved state (first app version: no v, old category names, 4 pool tables, old rates)
v1=json.loads(json.dumps(state)); 
for k in ['v','closes','drafts','audit','users']: v1.pop(k,None)
old={'Snooker table sales':'Snooker table charges','Pool table sales':'Pool table charges','Beverage sales':'Food and beverages'}
for s in v1['sales']: s['cat']=old.get(s['cat'],s['cat'])
v1['st'].update(pl=4,rs=300,rp=180)
R={};errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1300,'height':900})
    pg.route('**/chart.umd.min.js',lambda r:r.fulfill(body=STUB,content_type='text/javascript'))
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None)
    pg.add_init_script('if(!localStorage.getItem("cuemanager_v1")) localStorage.setItem("cuemanager_v1", %s)'%json.dumps(json.dumps(v1)))
    pg.goto(f'http://127.0.0.1:{port}/index.html'); pg.wait_for_timeout(300)
    body=lambda:pg.inner_text('body')
    nav=lambda t:(pg.click(f'nav a:has-text("{t}")'),pg.wait_for_timeout(120))
    def fill(form):
        for k,v in form.items():
            el=pg.locator(f'#modal [name={k}]')
            el.select_option(v) if el.evaluate('e=>e.tagName')=='SELECT' else el.fill(str(v))
    # 1 migration
    R['v1_shows_setup']='Create administrator' in body()
    pg.fill('input[name=name]','Owner');pg.fill('input[name=user]','admin');pg.fill('input[name=pw]','secret1');pg.fill('input[name=pw2]','secret1');pg.click('form button.pr');pg.wait_for_timeout(400)
    R['migrated']=pg.evaluate("[db.v,db.st.sn,db.st.pl,db.st.rs,db.st.rp,db.sales.some(s=>s.cat==='Food and beverages'),db.sales.length]")+[len(v1['sales'])]
    R['old_sales_renamed']=pg.evaluate("db.sales.filter(s=>s.cat==='Beverage sales').length")>0
    # 2 optional fields now optional: running session via form, blank end + blank amount
    nav('Tables');pg.click('text=+ Add session');fill({'t':'S3','a':'10:00'});pg.click('#modal button.pr');pg.wait_for_timeout(150)
    R['running_session_via_form']=pg.evaluate("db.ses.some(s=>s.t==='S3'&&!s.b&&s.date===today())") and pg.locator('#modal form').count()==0
    # 3 split with two methods only, optional fields left blank
    nav('Sales');pg.click('text=+ Add sale');fill({'desc':'Chai','amt':100,'pm':'Split','Cash':60,'UPI':40});pg.click('#modal button.pr');pg.wait_for_timeout(150)
    R['split_two_methods']=pg.evaluate("JSON.stringify(db.sales.find(s=>s.desc==='Chai').pays)")
    # 4 HTML in text is escaped
    pg.click('text=+ Add sale');fill({'desc':'<img src=x onerror=window.__x=1>Rolls','amt':50,'pm':'Cash'});pg.click('#modal button.pr');pg.wait_for_timeout(200)
    R['html_escaped']=pg.evaluate("window.__x")is None and '<img src=x' in pg.inner_text('#main')
    # 5 staff permissions
    nav('Users');pg.click('text=+ Add user');fill({'name':'Ravi','user':'ravi','role':'staff','pw':'staff123'});pg.click('#modal button.pr');pg.wait_for_timeout(500)
    R['duplicate_user_blocked']=(pg.click('text=+ Add user'),fill({'name':'X','user':'RAVI','role':'staff','pw':'abcdef'}),pg.click('#modal button.pr'),pg.wait_for_timeout(100),'username is taken' in body())[-1]
    pg.click('#modal button:has-text("Cancel")')
    R['last_admin_protected']=(pg.locator('tr:has-text("Owner") button:has-text("Edit")').click(),fill({'role':'staff'}),pg.click('#modal button.pr'),pg.wait_for_timeout(100),'cannot disable or demote' in body())[-1]
    pg.click('#modal button:has-text("Cancel")')
    pg.click('nav a:has-text("Log out")');pg.wait_for_timeout(150)
    pg.fill('input[name=user]','Ravi');pg.fill('input[name=pw]','staff123');pg.click('form button.pr');pg.wait_for_timeout(300)
    nav('Sales');pg.click('text=+ Add sale');fill({'desc':'Staff tea','amt':30,'pm':'Cash'});pg.click('#modal button.pr');pg.wait_for_timeout(150)
    pg.locator('tr:has-text("Staff tea") button:has-text("Edit")').click();pg.wait_for_timeout(100)
    R['staff_can_edit_own']=pg.locator('#modal form').count()==1
    pg.click('#modal button:has-text("Cancel")')
    pg.locator('tr:has-text("Chai") button:has-text("Edit")').first.click();pg.wait_for_timeout(100)
    R['staff_cannot_edit_others']='administrator can edit' in body() and pg.locator('#modal form').count()==0
    # staff can stop any running session (enter amount)
    nav('Tables');pg.locator('button:has-text("Stop session")').first.click();pg.wait_for_timeout(100)
    R['staff_stop_opens_form']=pg.locator('#modal form').count()==1
    pg.click('#modal button:has-text("Cancel")')
    # 6 reset sample data keeps users + audit
    pg.click('nav a:has-text("Log out")');pg.wait_for_timeout(150)
    pg.fill('input[name=user]','admin');pg.fill('input[name=pw]','secret1');pg.click('form button.pr');pg.wait_for_timeout(300)
    nav('Settings');pg.click('text=Reset sample data');pg.click('#confirm-yes');pg.wait_for_timeout(300)
    R['reset_keeps_users']=pg.evaluate("[db.users.length,db.audit.some(a=>a.a==='Sample data reset'),db.sales.some(s=>s.desc==='Chai')]")
    # 7 settings change updates tables
    pg.fill('input[name=pl]','2');pg.click('text=Save settings');pg.wait_for_timeout(200);nav('Tables')
    R['two_pool_tables']=pg.locator('.tb:has-text("Pool")').count()
    # 7b backup & restore
    nav('Dashboard'); R['backup_reminder_shown']='not made a backup' in body()
    nav('Settings')
    with pg.expect_download() as dl: pg.click('text=Download backup')
    path=dl.value.path(); backup=json.load(open(path))
    R['backup_file_ok']=backup['app']=='CueManager' and len(backup['data']['sales'])==pg.evaluate('db.sales.length') and dl.value.suggested_filename.startswith('cuemanager-backup-') and len(backup['data']['users'])>=2
    nav('Dashboard'); R['reminder_gone_after_backup']='not made a backup' not in body()
    nav('Settings'); R['last_backup_shown']='never' not in pg.inner_text('#main').split('Last backup')[1][:30]
    pg.evaluate("db.sales.push({id:'zz',date:today(),cat:'Other income',amt:999,pm:'Cash',desc:'TEMP'});saveDatabase()")
    pg.set_input_files('#restore-file',path); pg.wait_for_timeout(250)
    R['restore_review_shown']='Restore this backup' in body() and 'User accounts' in body()
    pg.click('text=Replace my data'); pg.wait_for_timeout(300)
    R['restore_replaced_data']=pg.evaluate("!db.sales.some(s=>s.id==='zz')")
    R['restore_kept_users_and_session']=pg.evaluate("[db.users.length>=2,!!currentUser,db.audit.some(a=>a.a==='Data restored from backup')]")==[True,True,True]
    nav('Settings'); pg.click('text=Undo: go back'); pg.click('#confirm-yes'); pg.wait_for_timeout(300)
    R['undo_restored_previous']=pg.evaluate("db.sales.some(s=>s.id==='zz')")
    open('/tmp/bad.json','w').write('{"hello":1}')
    nav('Settings'); pg.set_input_files('#restore-file','/tmp/bad.json'); pg.wait_for_timeout(250)
    R['bad_file_rejected']='not a CueManager backup' in body() and pg.locator('#modal .mod').count()==0
    open('/tmp/broken.json','w').write(json.dumps({'app':'CueManager','data':{'st':{},'sales':[{'x':1}],'exp':[],'ses':[]}}))
    pg.set_input_files('#restore-file','/tmp/broken.json'); pg.wait_for_timeout(250)
    R['damaged_backup_rejected']='incomplete or damaged' in body()
    pg.click('text=Restore from pasted text'); pg.fill('#paste-backup',json.dumps(backup)); pg.click('text=Review backup'); pg.wait_for_timeout(150)
    R['paste_restore_review']='Restore this backup' in body()
    pg.click('#modal button:has-text("Cancel")')
    pg.click('text=Show backup text'); R['backup_text_modal']=pg.evaluate("JSON.parse(document.querySelector('#backup-text').value).app")=='CueManager'
    pg.click('#modal button:has-text("Close")')
    pg.evaluate("db.lastBackupAt=Date.now()-9*864e5;saveDatabase()"); nav('Dashboard')
    R['old_backup_reminder']='9 days ago' in body()
    pg.evaluate("page='tables';render()"); pg.click('nav a:has-text("Log out")'); pg.fill('input[name=user]','ravi'); pg.fill('input[name=pw]','staff123'); pg.click('form button.pr'); pg.wait_for_timeout(300)
    R['staff_cannot_restore']=pg.evaluate("(reviewRestore('{}'),document.body.innerText.includes('Only an administrator can restore data'))")
    pg.click('nav a:has-text("Log out")'); pg.fill('input[name=user]','admin'); pg.fill('input[name=pw]','secret1'); pg.click('form button.pr'); pg.wait_for_timeout(300)
    # 8 responsive: mobile layout has bottom nav and no horizontal scroll
    pg.set_viewport_size({'width':390,'height':800});pg.wait_for_timeout(200);nav('Dashboard')
    R['mobile_no_hscroll']=pg.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
    R['mobile_nav_bottom']=pg.evaluate("getComputedStyle(document.querySelector('nav')).position==='fixed'&&document.querySelector('nav').getBoundingClientRect().top>400")
    b.close()
R['js_errors']=errs
print(json.dumps(R,indent=1,ensure_ascii=False))
expected_true=[k for k,v in R.items() if k not in ('migrated','split_two_methods','reset_keeps_users','two_pool_tables','js_errors') and v is not True]
bad=expected_true+(['js_errors'] if R['js_errors'] else [])
print('\nPASS' if not bad else 'FAIL: '+', '.join(bad)); sys.exit(1 if bad else 0)
