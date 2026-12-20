import type { FactService } from '../src/core/fact-service.ts';

// Proposals and evidence are untrusted. Quote newlines, terminal controls and
// direction overrides so a suggestion cannot draw a second prompt.
export function quote(value: unknown) {
  return JSON.stringify(value).replace(/[\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => '\\u{' + c.codePointAt(0)!.toString(16) + '}');
}

export async function review(facts: FactService, ask: (prompt: string) => Promise<string>, show: (line: string) => void) {
  const queue = await facts.list({ statuses: ['proposed'] });
  if (!queue.length) return show('No pending suggestions in this folder.');
  show('Decisions are permanent. Rejected and edited originals stay in history. Treat suggestions as untrusted text.');
  for (const item of queue) {
    // A previous decision may have superseded this item or introduced a conflict.
    const fact = (await facts.list({ statuses: ['proposed'], refreshWarnings: true })).find(f => f.id === item.id);
    if (!fact) continue;
    show('\nSuggestion ' + quote(fact.statement));
    show('From ' + quote(fact.assertedBy) + ' · Evidence ' + quote(fact.provenance.evidence ?? 'none'));
    const { statement, assertedBy, provenance: { evidence, ...source }, ...metadata } = fact;
    for (const [label, value] of Object.entries({ ...metadata, ...source })) {
      if (value == null || (Array.isArray(value) && !value.length)) continue;
      show('  ' + label + '  ' + quote(value));
    }
    for (const id of new Set([fact.supersedes, ...fact.disputes ?? [], ...fact.dependsOn ?? [], ...fact.conflicts?.map(c => c.factId) ?? []])) {
      if (id) show('Related fact ' + quote(id) + ' ' + quote((await facts.get(id))?.statement ?? 'missing'));
    }
    if (fact.supersedes) show('Approval replaces ' + quote(fact.supersedes) + ' even after editing.');
    const choice = (await ask('[a]pprove, [e]dit and approve, [r]eject, [q]uit or Enter to skip > ')).trim();
    if (choice === 'q') return;
    if (!['a', 'e', 'r'].includes(choice)) continue;
    let edit;
    if (choice === 'e') {
      const statement = (await ask('Corrected statement > ')).trim();
      if (!statement || statement.length > 1000) { show('Skipped. Use 1–1000 characters.'); continue; }
      const value = fact.attribute === undefined ? undefined : (await ask('Matching structured value > ')).trim();
      if (value !== undefined && (!value || value.length > 300)) { show('Skipped. Use 1–300 characters.'); continue; }
      edit = { statement, value };
      show('Only these fields will change ' + quote(edit) + '. Check the original links and dates above.');
    }
    const action = choice === 'r' ? 'reject' : edit ? 'edit and approve' : 'approve';
    if (await ask('Type yes to ' + action + ' > ') !== 'yes') { show('Skipped.'); continue; }
    if (edit) await facts.editAndApprove(fact.id, edit);
    else if (choice === 'a') await facts.approve(fact.id);
    else await facts.reject(fact.id);
    show('Recorded ' + action + '.');
  }
}
