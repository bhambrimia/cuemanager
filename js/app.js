/* App shell: navigation, the render loop and start-up. Loaded last. */

function goTo(id) {
  if (id === 'password') return openChangePassword(); // cloud mode only
  page = id;
  render();
  scrollTo(0, 0);
}

/** Local mode: sign in when no user is signed in or none exists yet. Cloud mode: until data is loaded. */
const needsLogin = () => (CLOUD ? cloudPhase !== 'ready' || !currentUser : !db.users.length || !currentUser);

/** Draw the whole screen: setup/sign-in if needed, otherwise navigation plus the current page. */
function render() {
  destroyCharts();
  const nav = $('#nav');
  const main = $('#main');

  if (needsLogin()) {
    nav.style.display = 'none';
    main.style.marginLeft = 0;
    main.innerHTML = CLOUD ? cloudAuthScreen() : authScreen(!db.users.length);
    return;
  }
  nav.style.display = '';
  main.style.marginLeft = '';

  if (page === 'logout') return logout();
  if (!canOpenPage(page)) page = isAdmin() ? 'dash' : 'tables';

  nav.innerHTML =
    `<div class="logo">Cue<b>Manager</b></div>
     <div class="biz">${esc(db.st.name)}<br>${CLOUD ? '<span class="gold" id="cloud-status">☁ All changes saved</span>' : '<span class="gold">Local-only storage</span>'}<br>👤 ${esc(currentUser.name)} · ${currentUser.role}</div>` +
    PAGES.filter((p) => canOpenPage(p.id) && (CLOUD || !p.cloudOnly))
      .map((p) => `<a class="${page === p.id ? 'on' : ''}" onclick="goTo('${p.id}')"><span>${p.icon}</span>${p.label}</a>`)
      .join('');
  main.innerHTML = views[page]();
  mountCharts();
}

/* ---- Start-up ---- */
async function startApp() {
  if (CLOUD) {
    render(); // "Connecting…"
    await cloudStart();
  } else {
    loadDatabase();
    restoreSession();
    render();
  }

  setInterval(async () => {
    const busy = document.querySelector('#modal .mod') || document.activeElement?.closest('#main');
    if (busy || !currentUser) return;
    if (CLOUD) {
      // Pick up other people's changes (never while there are unsaved ones).
      if (cloudPending) return;
      try {
        await cloudReload();
        render();
      } catch (e) {
        setCloudStatus('error');
      }
    } else if (page === 'tables' || page === 'dash') {
      render(); // keep running-session timers fresh
    }
  }, CLOUD ? 30000 : 60000);
}
startApp();
