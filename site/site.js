// Set this once the code is public. Until then the setup prompt can't be copied
// and the page says the code isn't out yet.
const REPO_URL = '';

const $ = (id) => document.getElementById(id);

if (REPO_URL) {
  $('repo').textContent = REPO_URL;
  $('licence-tense').textContent = 'is';
  for (const el of document.querySelectorAll('.not-public')) el.hidden = true;
  $('copy-prompt').disabled = false;
}

// The example record. Nothing is stored: reloading the page starts it again.
for (const el of document.querySelectorAll('.needs-js')) el.hidden = false;
for (const button of document.querySelectorAll('[data-decide]')) {
  button.addEventListener('click', () => {
    const row = button.closest('li');
    const fact = row.querySelector('.fact');
    const approved = button.dataset.decide === 'approve';
    fact.classList.toggle('pencil', !approved);
    fact.classList.add(approved ? 'ink' : 'struck');
    row.querySelector('.note').textContent = approved
      ? 'Approved by you'
      : 'Rejected by you. Apps won’t see it as a fact.';
    row.removeAttribute('data-open');
    // Move focus before the pressed button goes, so keyboard users keep their place.
    fact.focus({ preventScroll: true });
    row.querySelector('.decide').hidden = true;
    const left = document.querySelectorAll('[data-open]').length;
    $('waiting').textContent = left ? `${left} waiting for you` : 'Nothing waiting';
  });
}

$('copy-prompt').addEventListener('click', async ({ currentTarget: button }) => {
  const label = 'Copy prompt';
  try {
    await navigator.clipboard.writeText($('prompt').textContent);
    button.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren($('prompt'));
    button.textContent = 'Selected: press copy';
  }
  setTimeout(() => { button.textContent = label; }, 2000);
});
