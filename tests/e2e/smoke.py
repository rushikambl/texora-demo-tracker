"""Browser smoke test against the e2e build (fake Firebase).
Run:  npx vite build --mode e2e && python3 tests/e2e/smoke.py
Needs: pip install playwright (and a Chrome/Chromium binary; set CHROME=/path if not /usr/bin/google-chrome)."""
import functools, http.server, os, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', '.e2e')
OUT = os.environ.get('SHOTS', '/tmp')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 4173), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()

errors, checks = [], []
def check(name, cond):
    checks.append((name, bool(cond)))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'))
    m = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    m.on('pageerror', lambda e: errors.append(str(e)))
    m.on('console', lambda c: c.type == 'error' and errors.append(c.text))
    m.goto('http://127.0.0.1:4173/'); m.wait_for_timeout(600)
    check('today demos', m.locator('#l-demos .lead-row').count() == 1)
    check('overdue count', m.inner_text('#s-over') == '1')
    m.screenshot(path=f'{OUT}/e2e-today.png')

    # detail + note + follow-up + log call
    m.click('#l-demos .lead-row'); m.wait_for_timeout(400)
    check('detail accountant', 'Pintu' in m.inner_text('#d-body'))
    m.fill('#d-note', 'Wants GST invoice'); m.press('#d-note', 'Enter'); m.wait_for_timeout(200)
    check('note added', 'Wants GST invoice' in m.inner_text('#d-body'))
    m.click('[data-action=setFu][data-days="3"]'); m.wait_for_timeout(200)
    m.click('.qa [data-action=openCall]'); m.wait_for_timeout(400)
    m.click('#c-out [data-v="Call back later"]'); m.fill('#c-note', 'Busy'); m.click('[data-action=saveCall]'); m.wait_for_timeout(500)
    check('call logged', 'Call back later: Busy' in m.inner_text('#d-body'))
    m.screenshot(path=f'{OUT}/e2e-detail.png')

    # status update to won
    m.click('#d-body [data-action=openStatus]'); m.wait_for_timeout(400)
    m.select_option('#u-st', 'closed'); m.fill('#u-amt', '55000'); m.click('[data-action=saveStatus]'); m.wait_for_timeout(500)
    check('won', 'Won' in m.inner_text('#d-body'))
    m.keyboard.press('Escape'); m.wait_for_timeout(300)

    # new lead with master pickers + duplicate warning
    m.click('#fab'); m.wait_for_timeout(400)
    m.fill('#f-name', 'Test Lead'); m.fill('#f-ph', '9825572748'); m.wait_for_timeout(100)
    check('duplicate warning', 'Vibhorbhai' in m.inner_text('#f-dup'))
    m.fill('#f-ph', '9000000001')
    m.select_option('#f-acc', '__new'); m.fill('#f-acc-new', 'Rakesh')
    m.click('#f-cursw [data-v="Equal"]'); m.fill('#f-cursw-new', 'Tally'); m.press('#f-cursw-new', 'Enter')
    m.select_option('#f-ref', 'Alpeshbhai'); m.select_option('#f-biz', 'Rapier')
    m.click('#f-save'); m.wait_for_timeout(600)

    # leads filters and sorting
    m.click('.tab[data-arg=leads]'); m.wait_for_timeout(300)
    m.click('#filter-toggle'); m.wait_for_timeout(100)
    m.select_option('#f-acc-f', 'Rakesh'); m.wait_for_timeout(200)
    check('filter by accountant', m.eval_on_selector_all('#l-leads .lead-name', 'e=>e.map(x=>x.textContent)') == ['Test Lead'])
    m.select_option('#f-acc-f', ''); m.select_option('#f-sw-f', 'Equal'); m.wait_for_timeout(200)
    check('filter by software', len(m.eval_on_selector_all('#l-leads .lead-name', 'e=>e')) == 2)
    m.select_option('#f-sw-f', ''); m.fill('#q', 'aarvi'); m.wait_for_timeout(200)
    check('search', m.eval_on_selector_all('#l-leads .lead-name', 'e=>e.map(x=>x.textContent)') == ['Vibhorbhai'])
    m.click('#q-clear'); m.select_option('#f-sort', 'acc'); m.wait_for_timeout(200)
    m.screenshot(path=f'{OUT}/e2e-leads.png')

    # masters: auto-seeded, rename cascades
    m.click('#mastersBtn'); m.wait_for_timeout(300)
    names = m.eval_on_selector_all('#m-list .lead-name', 'e=>e.map(x=>x.textContent)')
    check('masters seeded', {'Pintu', 'Hardik', 'Rakesh'} <= set(names))
    m.click('#m-list .m-row:has-text("Pintu")'); m.wait_for_timeout(400)
    m.fill('#me-name', 'Pintu Shah'); m.click('[data-action=mSave]'); m.wait_for_timeout(600)
    m.click('[data-action=mType][data-arg=ref]'); m.click('#m-list .m-row:has-text("Alpeshbhai")'); m.wait_for_timeout(300)
    m.click('[data-action=mLeads]'); m.wait_for_timeout(300)
    check('show leads for reference giver', len(m.eval_on_selector_all('#l-leads .lead-name', 'e=>e')) == 4)
    check('rename cascaded', 'Acct: Pintu Shah' in m.inner_text('#l-leads'))

    # agenda, reports, clients, export
    m.click('.tab[data-arg=agenda]'); m.wait_for_timeout(200)
    check('agenda overdue', 'Overdue' in m.inner_text('#agenda'))
    m.click('.tab[data-arg=reports]'); m.wait_for_timeout(200)
    check('reports catalog has 17 reports', m.locator('.rp-card').count() == 17)
    m.click('[data-action=openReport][data-arg=won]'); m.wait_for_timeout(200)
    m.select_option('#rp-period', 'all'); m.wait_for_timeout(200)
    check('won register total', '₹80,000' in m.inner_text('#rp-table tfoot'))
    with m.expect_download() as dl:
        m.click('[data-action=exportReport]')
    check('report export', dl.value.suggested_filename.endswith('.csv'))
    m.screenshot(path=f'{OUT}/e2e-reports.png', full_page=True)
    m.click('[data-action=closeReport]'); m.wait_for_timeout(100)
    m.click('.tab[data-arg=clients]'); m.wait_for_timeout(200)
    check('clients', m.locator('#l-won .lead-row').count() == 2)
    check('no horizontal scroll', not m.evaluate('document.documentElement.scrollWidth > innerWidth'))

    d = b.new_page(viewport={'width': 1440, 'height': 900})
    d.on('pageerror', lambda e: errors.append(str(e)))
    d.goto('http://127.0.0.1:4173/'); d.wait_for_timeout(500)
    check('desktop sidebar', d.is_visible('.sidebar') and not d.is_visible('.tabs'))
    d.keyboard.press('l'); d.wait_for_timeout(200)
    check('shortcut L opens leads', d.inner_text('#pg-title') == 'Leads')
    check('desktop table header', d.is_visible('.lead-thead'))
    d.keyboard.press('j'); d.keyboard.press('Enter'); d.wait_for_timeout(400)
    check('J + Enter opens a lead', d.evaluate("document.getElementById('detOv').classList.contains('open')"))
    d.keyboard.press('u'); d.wait_for_timeout(400)
    check('U opens update status', d.evaluate("document.getElementById('stOv').classList.contains('open')"))
    d.keyboard.press('Escape'); d.wait_for_timeout(200)
    d.keyboard.press('Shift+?'); d.wait_for_timeout(300)
    check('? shows shortcuts', d.evaluate("document.getElementById('kbOv').classList.contains('open')"))
    d.keyboard.press('Escape'); d.keyboard.press('n'); d.wait_for_timeout(300)
    check('N opens new lead', d.evaluate("document.getElementById('formOv').classList.contains('open')"))
    d.screenshot(path=f'{OUT}/e2e-desktop.png')
    d.keyboard.press('Escape'); d.wait_for_timeout(400)
    d.keyboard.press('b'); d.wait_for_timeout(300)
    check('dashboard KPIs', d.locator('#dash-kpis .kpi').count() == 6 and d.locator('#dash-trend rect').count() == 12)
    d.screenshot(path=f'{OUT}/e2e-dashboard.png')
    d.keyboard.press('l'); d.wait_for_timeout(300)
    d.locator('#l-leads .lr .sel input').nth(0).check(); d.locator('#l-leads .lr .sel input').nth(1).check(); d.wait_for_timeout(200)
    check('bulk bar shows selection', d.is_visible('#bulk') and d.inner_text('#bulk-n') == '2 selected')
    d.screenshot(path=f'{OUT}/e2e-bulk.png')
    d.click('[data-action=bulkClear]')
    d.click('.th-grid [data-arg=name]'); d.wait_for_timeout(200)
    check('sort by name', d.locator('#l-leads .lead-name').first.inner_text() == 'Ankitbhai')
    d.keyboard.press('Control+k'); d.wait_for_timeout(300); d.keyboard.type('satish'); d.wait_for_timeout(200); d.keyboard.press('Enter'); d.wait_for_timeout(500)
    check('Ctrl+K finds and opens a lead', 'Satishbhai' in d.inner_text('#d-body'))
    d.keyboard.press('Escape'); d.wait_for_timeout(300)
    d.keyboard.press('r'); d.wait_for_timeout(200)
    d.click('[data-action=openReport][data-arg=team]'); d.wait_for_timeout(300)
    check('team performance report', d.locator('#rp-table tbody tr').count() >= 2)
    d.screenshot(path=f'{OUT}/e2e-report-team.png')

    # ---- Roles: each one signs in fresh (fake auth reads e2e-uid from localStorage) ----
    def as_role(uid, w=1440, h=900):
        ctx = b.new_context(viewport={'width': w, 'height': h})
        ctx.add_init_script(f"localStorage.setItem('e2e-uid', '{uid}')")
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(f'{uid}: {e}'))
        pg.goto('http://127.0.0.1:4173/'); pg.wait_for_timeout(700)
        return pg
    vis = lambda pg, sel: pg.evaluate(f"(() => {{ const e = document.querySelector('{sel}'); return !!e && e.offsetParent !== null; }})()")

    o = as_role('u-owner')
    o.keyboard.press('t'); o.wait_for_timeout(300)
    check('owner: Team lists 5 people', o.locator('#l-team .team-row').count() == 5)
    o.click('#p-team [data-action=openTeammate]'); o.wait_for_timeout(400)
    check('owner: can create every role but owner', o.evaluate("[...document.querySelectorAll('#t-role option')].map(x=>x.value).join()") == 'admin,sales,demo,support,partner,viewer')
    o.select_option('#t-role', 'partner'); o.wait_for_timeout(100)
    check('owner: partner needs a reference name', vis(o, '#t-ref'))
    o.screenshot(path=f'{OUT}/e2e-team-add.png')
    o.keyboard.press('Escape'); o.wait_for_timeout(300)
    o.screenshot(path=f'{OUT}/e2e-team.png')
    o.keyboard.press('l'); o.wait_for_timeout(300)
    o.locator('#l-leads .lead-row').first.click(); o.wait_for_timeout(400)
    check('owner: sees delete', 'Delete lead' in o.inner_text('#d-body'))
    check('owner: sees who it is assigned to', 'Assigned to' in o.inner_text('#d-body'))
    o.context.close()

    sp = as_role('u-sales')
    check('sales: sees only own 2 leads', sp.inner_text('#fb-label') == 'Live · 2')
    check('sales: no Team or Masters', not vis(sp, '.sb-item[data-arg=team]') and not vis(sp, '.sb-item[data-arg=masters]'))
    sp.keyboard.press('l'); sp.wait_for_timeout(300)
    sp.locator('#l-leads .lead-row').first.click(); sp.wait_for_timeout(400)
    body = sp.inner_text('#d-body')
    check('sales: no delete, can log calls', 'Delete lead' not in body and 'Log call' in body)
    sp.click('#d-body [data-action=openStatus]'); sp.wait_for_timeout(500)
    check('sales: cannot mark Won', sp.evaluate("[...document.querySelectorAll('#u-st option')].filter(o=>!o.disabled).map(o=>o.value).join()") == 'call,demo')
    sp.context.close()

    dp = as_role('u-demo')
    check('demo: sees only the demo booked for them', dp.inner_text('#fb-label') == 'Live · 1')
    check('demo: no deal values', not vis(dp, '#pipe-val'))
    dp.context.close()

    pp = as_role('u-partner', 390, 844)
    check('partner: only the Leads page, no bottom tabs', pp.inner_text('#pg-title') == 'Leads' and not vis(pp, '.tabs'))
    pp.click('#fab'); pp.wait_for_timeout(400)
    check('partner: short lead form', not vis(pp, '#f-st') and not vis(pp, '#f-val'))
    pp.screenshot(path=f'{OUT}/e2e-partner.png')
    pp.context.close()

    vp = as_role('u-viewer')
    check('viewer: no add button', not vis(vp, '.sb-add'))
    vp.keyboard.press('c'); vp.wait_for_timeout(300)
    vp.locator('#l-won .lead-row').first.click(); vp.wait_for_timeout(400)
    vb = vp.inner_text('#d-body')
    check('viewer: no phone and no actions', '9427788990' not in vb and 'Edit lead' not in vb)
    vp.context.close()

    so = as_role('none', 390, 844)
    check('signed out: sign-in page', vis(so, '#auth-form') and so.inner_text('#auth-title') == 'Sign in')
    so.screenshot(path=f'{OUT}/e2e-signin.png')
    so.context.close()
    b.close()
srv.shutdown()

failed = [n for n, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} checks passed")
for n in failed: print('FAILED:', n)
for e in errors: print('PAGE ERROR:', e)
sys.exit(1 if failed or errors else 0)
