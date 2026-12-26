const byId = (id) => document.getElementById(id);
const targetOf = (button) => byId(button.getAttribute('aria-controls'));

function disclosure(button) {
  const target = targetOf(button);
  const setOpen = (open) => button.setAttribute('aria-expanded', String(open));
  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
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
  const added = [];
  let current = 0;

  // The suggestion becomes a dot in its topic, in the colour of the app that made it.
  function keep({ topic, from }) {
    const column = document.querySelector(`.field [data-topic="${topic}"]`);
    const stack = column.querySelector('svg');
    const place = stack.childElementCount;
    const dot = document.createElementNS(stack.namespaceURI, 'circle');
    for (const [name, value] of Object.entries({ class: from + ' new', cx: place % 5 * 10 + 5, cy: 45 - Math.floor(place / 5) * 10, r: 4 })) dot.setAttribute(name, value);
    stack.append(dot);
    added.push(dot);
    column.querySelector('strong').textContent = place + 1;
  }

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
    reset.hidden = remaining === rows.length;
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
    countOnce('demo');
    row.dataset.decision = correction ? 'Edited and approved' : accepted ? 'Approved' : 'Rejected';
    if (accepted) {
      const item = document.createElement('li');
      const attribution = document.createElement('span');
      attribution.textContent = correction ? 'Edited by you' : 'From ' + row.querySelector('.byline strong').textContent;
      item.append(correction ?? row.querySelector('.fact').textContent, attribution);
      approved.append(item);
      keep(row.dataset);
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
    for (const dot of added.splice(0)) {
      const stack = dot.parentElement;
      dot.remove();
      stack.parentElement.querySelector('strong').textContent = stack.childElementCount;
    }
    show(0).focus();
    status.textContent = 'Example reset. ' + byId('waiting').textContent + '.';
  });
  show(0);
  byId('suggestions').dataset.ready = '';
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

// A link can point inside something that's put away: another phone's guide, a later example or a closed question.
function reveal() {
  const target = byId(location.hash.slice(1));
  if (!target) return;
  const control = [...document.querySelectorAll('button[aria-pressed]')].find((button) => targetOf(button).contains(target));
  control?.click();
  selectFact?.(target);
  const detail = target.closest('details');
  if (detail) detail.open = true;
  target.scrollIntoView();
}
if (byId('works')) {
  window.addEventListener('hashchange', reveal);
  reveal();
}

function filterDocs(input) {
  const normalise = (text) => text.trim().toLowerCase().replaceAll('’', "'");
  const groups = [...document.querySelectorAll('.doc-group')].map((group) => ({
    group,
    category: document.querySelector(`.jump a[href="#${group.querySelector('h2').id}"]`).parentElement,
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

// Plays while it's on screen. The controls always work, and it never starts by itself for anyone who prefers less motion.
const reel = document.querySelector('.reel');
reel?.addEventListener('playing', () => countOnce('film'));
if (reel && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let ours = false;
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !reel.dataset.seen) { reel.dataset.seen = 'yes'; ours = true; reel.play().catch(() => {}); }
    else if (entry.isIntersecting && ours) reel.play().catch(() => {});
    else if (!entry.isIntersecting) { ours = !reel.paused; reel.pause(); }
  }, { threshold: .4 }).observe(reel);
}

// Asks to hear about hosted accounts. CloudFront signs the request for the function, which needs a hash of the body.
for (const form of document.querySelectorAll('[data-interest]')) {
  const input = form.querySelector('[name="email"]');
  const answer = form.querySelector('.answer');
  async function send(remove) {
    input.removeAttribute('aria-invalid');
    if (!input.value.trim() || !input.checkValidity()) {
      input.setAttribute('aria-invalid', 'true');
      answer.textContent = 'Enter your email address first.';
      return input.focus();
    }
    const buttons = form.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    answer.textContent = 'Sending…';
    try {
      const body = JSON.stringify({ email: input.value, website: form.querySelector('[name="website"]').value, ...(remove ? { remove } : {}) });
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const response = await fetch('/interest', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', body,
        headers: { 'content-type': 'application/json', 'x-amz-content-sha256': [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('') },
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      input.value = '';
      answer.textContent = remove ? 'If that address was on the list, it’s gone.' : 'Thanks. You’ll hear when it opens.';
      if (!remove) countOnce('interest');
    } catch (error) {
      answer.textContent = error instanceof SyntaxError || error instanceof TypeError || !error.message ? 'That didn’t work. Try again in a minute.' : error.message;
    }
    for (const button of buttons) button.disabled = false;
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); send(false); });
  form.querySelector('[data-remove]').addEventListener('click', () => send(true));
}

const counted = new Set();
function countOnce(action) {
  if (counted.has(action)) return;
  counted.add(action);
  countAction(action);
}

// Fixed event names only. Omit cookies, the page URL and any clipboard content.
function countAction(action) {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  fetch('/action.txt?event=' + action, {
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
  }).catch(() => {});
}

for (const link of document.querySelectorAll('a[href="/setup.html"], a[href^="https://github.com/"]')) {
  link.addEventListener('click', () => countAction(link.pathname === '/setup.html' ? 'setup' : link.pathname.includes('/releases/') ? 'download' : 'github'));
}
