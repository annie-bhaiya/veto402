import type { SupabaseClient } from '@supabase/supabase-js';

export function mountNote(host: HTMLElement, db: SupabaseClient, userId: string) {
  host.innerHTML = '<details style="padding:12px 16px"><summary style="cursor:pointer;font-weight:600">My private note</summary><form style="display:grid;gap:10px;margin-top:12px;max-width:32rem"><label>Saved to your account. Keep keys and payment details out.</label><textarea aria-label="Private note" maxlength="500" rows="3" disabled style="background:white;color:#222;padding:10px;border:1px solid #999;border-radius:6px"></textarea><div><button type="submit" disabled style="cursor:pointer;background:#292531;color:white;padding:9px 15px;border-radius:6px">Save</button> <button type="button" disabled style="cursor:pointer;color:inherit;background:transparent;padding:9px">Delete</button></div><span role="status">Loading…</span></form></details>';
  const form = host.querySelector('form')!;
  const field = form.querySelector('textarea')!;
  const status = form.querySelector('span')!;
  const buttons = form.querySelectorAll('button');
  async function sync(action: 'read'|'save'|'delete') {
    const note = field.value.trim();
    if (action === 'save' && !note) { status.textContent='Enter a note first.'; return; }
    field.disabled = true;
    buttons.forEach(b => b.disabled = true);
    status.textContent = 'Working…';
    try {
      const table = db.from('dashboard_notes');
      const result = await (action === 'read' ? table.select('note').eq('user_id',userId).maybeSingle()
        : action === 'save' ? table.upsert({user_id:userId,note}).select('note').single()
        : table.delete().eq('user_id',userId));
      if (result.error) throw result.error;
      field.value = result.data?.note ?? '';
      status.textContent = action === 'read' ? '' : action === 'save' ? 'Saved' : 'Deleted';
    } catch {
      status.textContent = 'Note unavailable. Refresh to retry.';
      if (action === 'read') return;
    }
    field.disabled = false;
    buttons.forEach(b => b.disabled = false);
  }
  form.onsubmit = e => { e.preventDefault(); void sync('save'); };
  buttons[1].onclick = () => { if (confirm('Delete your saved note?')) void sync('delete'); };
  void sync('read');
}
