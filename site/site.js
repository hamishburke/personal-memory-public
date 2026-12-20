const $ = (id) => document.getElementById(id);

// The example record. Nothing is stored: reloading the page starts it again.
for (const el of document.querySelectorAll('.needs-js')) el.hidden = false;
for (const button of document.querySelectorAll('[data-decide]')) {
  button.addEventListener('click', () => {
    const row = button.closest('li');
    const fact = row.querySelector('.fact');
    const approved = button.dataset.decide === 'approve';
    row.querySelector('.note').textContent = approved
      ? 'Approved by you'
      : 'Rejected by you. Apps won’t see it as a fact.';
    row.classList.toggle('rejected', !approved);
    row.removeAttribute('data-open');
    // Move focus before the pressed button goes, so keyboard users keep their place.
    fact.focus({ preventScroll: true });
    row.querySelector('.decide').hidden = true;
    const left = document.querySelectorAll('[data-open]').length;
    $('waiting').textContent = left ? `${left} waiting for you` : 'Nothing waiting';
  });
}

for (const tab of document.querySelectorAll('[data-example]')) {
  tab.addEventListener('click', () => {
    for (const other of document.querySelectorAll('[data-example]')) {
      other.setAttribute('aria-pressed', String(other === tab));
      $(`example-${other.dataset.example}`).hidden = other !== tab;
    }
    $('copy-example').dataset.copy = `example-${tab.dataset.example}`;
  });
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const source = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren(source);
      button.textContent = 'Selected: press copy';
    }
    setTimeout(() => { button.textContent = 'Copy prompt'; }, 2000);
  });
}

// Tabbed panels (the phone paths). Without JavaScript every panel shows, each under its own heading.
for (const group of document.querySelectorAll('.tabs')) {
  const tabs = [...group.querySelectorAll('[data-panel]')];
  if (!tabs.length) continue;
  const show = (tab) => {
    for (const other of tabs) {
      other.setAttribute('aria-pressed', String(other === tab));
      $(`panel-${other.dataset.panel}`).hidden = other !== tab;
    }
  };
  for (const tab of tabs) tab.addEventListener('click', () => show(tab));
  for (const heading of group.parentElement.querySelectorAll('.needs-nojs')) heading.hidden = true;
  show(tabs.find((t) => t.getAttribute('aria-pressed') === 'true') ?? tabs[0]);
}
