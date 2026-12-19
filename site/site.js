// Set this once the code is public. Until then the setup prompt can't be copied.
const REPO_URL = '';

const $ = (id) => document.getElementById(id);

function showPlan() {
  const plan = document.querySelector('input[name=plan]:checked').value;
  for (const id of ['self', 'aws', 'hosted']) $(`panel-${id}`).hidden = id !== plan;
}
for (const input of document.querySelectorAll('input[name=plan]')) input.addEventListener('change', showPlan);
showPlan();

if (REPO_URL) {
  $('repo').textContent = REPO_URL;
  $('not-public').hidden = true;
  $('copy-prompt').disabled = false;
}

function showStep(n) {
  $('step-1').hidden = n !== 1;
  $('step-2').hidden = n !== 2;
  $(`step-${n}-title`).focus();
}
$('to-step-2').addEventListener('click', () => showStep(2));
$('back').addEventListener('click', () => showStep(1));

function copyButton(button, source) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($(source).textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren($(source));
      button.textContent = 'Selected: press copy';
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  });
}
copyButton($('copy-prompt'), 'prompt');
copyButton($('copy-command'), 'command');

// The address goes into a shell command, so only accept plain https URLs.
function vaultUrl(value) {
  const text = value.trim();
  return /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(text) ? text : null;
}
$('vault-url').addEventListener('input', ({ target }) => {
  const url = vaultUrl(target.value);
  $('command-url').textContent = url ?? '<your MCP address>';
  $('copy-command').disabled = !url;
  const bad = target.value.trim() !== '' && !url;
  $('url-error').hidden = !bad;
  target.setAttribute('aria-invalid', String(bad));
});
