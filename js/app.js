/* App shell: navigation, the render loop and start-up. Loaded last. */

function goTo(id) {
  page = id;
  render();
  scrollTo(0, 0);
}

/** Draw the whole screen: setup/sign-in if needed, otherwise navigation plus the current page. */
function render() {
  destroyCharts();
  const nav = $('#nav');
  const main = $('#main');

  if (!db.users.length || !currentUser) {
    nav.style.display = 'none';
    main.style.marginLeft = 0;
    main.innerHTML = authScreen(!db.users.length);
    return;
  }
  nav.style.display = '';
  main.style.marginLeft = '';

  if (page === 'logout') return logout();
  if (!canOpenPage(page)) page = isAdmin() ? 'dash' : 'tables';

  nav.innerHTML =
    `<div class="logo">Cue<b>Manager</b></div>
     <div class="biz">${esc(db.st.name)}<br><span class="gold">Local-only storage</span><br>👤 ${esc(currentUser.name)} · ${currentUser.role}</div>` +
    PAGES.filter((p) => canOpenPage(p.id))
      .map((p) => `<a class="${page === p.id ? 'on' : ''}" onclick="goTo('${p.id}')"><span>${p.icon}</span>${p.label}</a>`)
      .join('');
  main.innerHTML = views[page]();
  mountCharts();
}

/* ---- Start-up ---- */
loadDatabase();
restoreSession();
render();

// Keep live screens (running sessions, occupancy) fresh, but never while a form is open or someone is typing.
setInterval(() => {
  const live = currentUser && (page === 'tables' || page === 'dash');
  if (live && !document.querySelector('#modal .mod')) render();
}, 60000);
