const byId = (id) => document.getElementById(id);
const targetOf = (button) => byId(button.getAttribute('aria-controls'));

function disclosure(button) {
  const target = targetOf(button);
  const setOpen = (open) => button.setAttribute('aria-expanded', String(open));
  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
  button.hidden = false;
  button.addEventListener('click', () => setOpen(!isOpen()));
  document.addEventListener('click', (event) => {
    if (!button.contains(event.target) && (!target.contains(event.target) || event.target.closest('a'))) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen() && button.offsetWidth) {
      setOpen(false);
      button.focus();
    }
  });
}
for (const button of document.querySelectorAll('.menu-toggle, .guide-toggle')) disclosure(button);

function switcher(group, onChange) {
  const options = group.querySelectorAll('button[aria-controls]');
  const select = (button) => {
    for (const other of options) {
      other.setAttribute('aria-pressed', String(other === button));
      targetOf(other).hidden = other !== button;
    }
    onChange?.(button);
  };
  for (const option of options) option.addEventListener('click', () => select(option));
  group.hidden = false;
  select(group.querySelector('[aria-pressed="true"]') ?? options[0]);
}

const phones = document.querySelector('.switcher');
if (phones) {
  switcher(phones);
  for (const heading of document.querySelectorAll('.device-guides .fallback')) heading.hidden = true;
}

function enableDemo(demo) {
  const rows = [...byId('suggestions').querySelectorAll('article')];
  const approved = byId('approved').querySelector('ul');
  const decision = byId('decision');
  const next = byId('next');
  const reset = demo.querySelector('[data-reset]');
  const status = byId('demo-status');
  const actions = demo.querySelector('.decide');
  const outcome = demo.querySelector('.outcome');
  const editor = byId('correction');
  const wording = byId('wording');
  const edit = byId('edit-fact');
  let current = 0;

  function show(index) {
    current = (index + rows.length) % rows.length;
    const row = rows[current];
    for (const other of rows) other.hidden = other !== row;
    byId('position').textContent = (current + 1) + ' of ' + rows.length;
    const remaining = rows.filter((item) => !item.dataset.decision).length;
    byId('waiting').textContent = remaining ? remaining + ' waiting' : 'All reviewed';
    editor.hidden = true;
    wording.value = '';
    actions.hidden = !!row.dataset.decision;
    for (const button of actions.children) button.setAttribute('aria-describedby', row.querySelector('.fact').id);
    outcome.hidden = !row.dataset.decision;
    decision.textContent = row.dataset.decision ?? '';
    decision.classList.toggle('rejected', row.dataset.decision === 'Rejected');
    next.hidden = remaining === 0;
    reset.disabled = remaining === rows.length;
    return row.querySelector('.fact');
  }

  for (const button of demo.querySelectorAll('[data-turn]')) {
    button.addEventListener('click', () => {
      const fact = show(current + Number(button.dataset.turn));
      status.textContent = byId('position').textContent + '. ' + fact.textContent + ' ' + decision.textContent;
    });
  }
  edit.addEventListener('click', () => {
    wording.value = rows[current].querySelector('.fact').textContent;
    editor.hidden = false;
    actions.hidden = true;
    wording.focus();
  });
  byId('cancel-edit').addEventListener('click', () => {
    show(current);
    edit.focus();
  });
  editor.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!wording.value.trim()) return wording.focus();
    decide(true, wording.value.trim());
  });
  actions.addEventListener('click', (event) => {
    const action = event.target.closest('[data-decide]');
    if (action) decide(action.dataset.decide === 'approve');
  });
  function decide(accepted, correction) {
    const row = rows[current];
    if (row.dataset.decision) return;
    row.dataset.decision = correction ? 'Edited and approved' : accepted ? 'Approved' : 'Rejected';
    if (accepted) {
      const item = document.createElement('li');
      const attribution = document.createElement('span');
      attribution.textContent = correction ? 'Edited by you' : 'From ' + row.querySelector('.byline strong').textContent;
      item.append(correction ?? row.querySelector('.fact').textContent, attribution);
      approved.append(item);
    }
    show(current);
    decision.focus({ preventScroll: true });
    status.textContent = byId('waiting').textContent + '. ' + approved.childElementCount + ' approved.';
  }
  next.addEventListener('click', () => {
    const offset = rows.findIndex((_, i) => !rows[(current + i) % rows.length].dataset.decision);
    if (offset !== -1) show(current + offset).focus({ preventScroll: true });
  });
  reset.addEventListener('click', () => {
    for (const row of rows) delete row.dataset.decision;
    approved.replaceChildren(approved.firstElementChild);
    show(0).focus();
    status.textContent = 'Example reset. ' + byId('waiting').textContent + '.';
  });
  demo.querySelector('.pager').hidden = false;
  demo.querySelector('.demo-actions').hidden = false;
  reset.hidden = false;
  show(0);
  return (target) => {
    const index = rows.indexOf(target.closest('article'));
    if (index !== -1) show(index);
  };
}
const selectFact = byId('demo') && enableDemo(byId('demo'));

function copyControl(button) {
  const label = button.querySelector('span');
  const initial = label.textContent;
  let timeout;
  let version = 0;
  const restore = () => {
    version++;
    clearTimeout(timeout);
    label.textContent = initial;
  };
  button.hidden = false;
  button.addEventListener('click', async () => {
    restore();
    const request = version;
    const source = byId(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent.trim());
      if (request !== version) return;
      label.textContent = 'Copied';
      if (button.dataset.copy === 'setup-prompt') countAction('copy');
    } catch {
      if (request !== version) return;
      window.getSelection()?.selectAllChildren(source);
      label.textContent = 'Text selected. Use Copy';
    }
    timeout = setTimeout(restore, 2500);
  });
  return restore;
}

function worksheet(form, restore) {
  const list = new Intl.ListFormat('en-GB');
  const chosen = (fieldset) => list.format([...fieldset.querySelectorAll(':checked')].map((input) => input.value));
  const [apps, sources] = form.querySelectorAll('fieldset');
  function personalise() {
    const device = byId('device').value;
    const connect = chosen(apps);
    const include = chosen(sources);
    byId('personalise').textContent = (device ? device + '. ' : '')
      + (connect ? 'Help me connect ' + connect + '. ' : '')
      + (include ? 'I want to keep ' + include + '. ' : '');
    restore();
  }
  form.hidden = false;
  form.addEventListener('change', personalise);
  window.addEventListener('pageshow', personalise);
}

for (const button of document.querySelectorAll('[data-copy]')) {
  const restore = copyControl(button);
  if (button.dataset.copy === 'setup-prompt') worksheet(byId('worksheet'), restore);
  if (button.id === 'copy-example') {
    switcher(document.querySelector('.options'), (option) => {
      restore();
      button.dataset.copy = targetOf(option).id;
    });
  }
}

function enableFile(nav) {
  const links = [...nav.querySelectorAll('a')];
  const file = nav.parentElement;
  const panels = links.map((link) => byId(link.hash.slice(1)));
  const controls = [...file.querySelectorAll('button[aria-pressed]')];

  function openPage(target) {
    const active = target?.closest('.paper') ?? panels[0];
    for (const [index, panel] of panels.entries()) {
      panel.hidden = panel !== active;
      if (panel === active) links[index].setAttribute('aria-current', 'location');
      else links[index].removeAttribute('aria-current');
    }
    if (!target || target === active) return;
    controls.find((button) => targetOf(button).contains(target))?.click();
    selectFact?.(target);
    const detail = target.closest('details');
    if (detail) detail.open = true;
  }
  function restorePage() {
    const target = byId(location.hash.slice(1));
    if (target && !file.contains(target)) {
      if (!nav.querySelector('[aria-current]')) openPage();
      return;
    }
    openPage(target);
    if (target) (panels.includes(target) ? nav : target).scrollIntoView({ block: 'nearest' });
  }
  file.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = byId(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    openPage(target);
    if (!nav.contains(link)) nav.querySelector('[aria-current]').focus({ preventScroll: true });
    if (!panels.includes(target)) target.scrollIntoView();
    else if (nav.getBoundingClientRect().top < 0 || matchMedia('(max-width: 800px)').matches) nav.scrollIntoView();
  });
  window.addEventListener('hashchange', restorePage);
  restorePage();
}
const dividers = document.querySelector('.dividers');
if (dividers) enableFile(dividers);

function filterDocs(input) {
  const normalise = (text) => text.trim().toLowerCase().replaceAll('’', "'");
  const groups = [...document.querySelectorAll('.doc-group')].map((group) => ({
    group,
    category: document.querySelector(`.doc-nav a[href="#${group.querySelector('h2').id}"]`).parentElement,
    guides: [...group.querySelectorAll('li')].map((li) => ({ li, text: normalise(group.querySelector('h2').textContent + ' ' + li.textContent) })),
  }));
  const empty = document.querySelector('.no-results');
  function filter() {
    const terms = normalise(input.value).split(/\s+/);
    let count = 0;
    for (const { group, category, guides } of groups) {
      let shown = 0;
      for (const { li, text } of guides) {
        li.hidden = !terms.every((term) => text.includes(term));
        if (!li.hidden) shown++;
      }
      category.hidden = group.hidden = shown === 0;
      count += shown;
    }
    byId('guide-count').textContent = input.value.trim() ? `${count} ${count === 1 ? 'guide' : 'guides'} found` : '';
    empty.hidden = count !== 0;
  }
  document.querySelector('.doc-filter').hidden = false;
  input.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
  empty.querySelector('button').addEventListener('click', () => {
    input.value = '';
    filter();
    input.focus();
  });
}
if (byId('guide-filter')) filterDocs(byId('guide-filter'));

for (const table of document.querySelectorAll('.doc .scroll table')) {
  const headings = table.tHead.rows[0].cells;
  if (headings.length > 2) {
    for (const cell of table.querySelectorAll('td')) {
      const label = document.createElement('span');
      label.className = 'column-label';
      label.setAttribute('aria-hidden', 'true');
      label.textContent = headings[cell.cellIndex].textContent;
      cell.prepend(label);
    }
  }
  table.classList.add('reflow');
  table.parentElement.removeAttribute('tabindex');
}

// Fixed event names only. Omit cookies, the page URL and any clipboard content.
function countAction(action) {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  fetch('/action.txt?event=' + action, {
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
  }).catch(() => {});
}

for (const link of document.querySelectorAll('a[href="/setup.html"], a[href^="https://github.com/"]')) {
  link.addEventListener('click', () => countAction(link.pathname === "/setup.html" ? 'setup' : 'github'));
}
