import { FormEvent, useState } from 'react';
import type { Gift, PageProps } from '../lib/types';
import { errorMessage, safeWebUrl } from '../lib/domain';
import { categoryLabel, normalKey, normalizeCategories } from '../lib/categories';
import './secondary.css';
import { PetNote } from './Pets';

interface Draft { recipient: string; idea: string; occasion: string; url: string; note: string; }
const emptyDraft: Draft = { recipient: '', idea: '', occasion: '', url: '', note: '' };

const LIMITS = { recipient: 80, idea: 200, occasion: 80, url: 2000, note: 1000 };

function validate(d: Draft): string | null {
  if (!d.recipient.trim()) return 'Informe para quem é a ideia.';
  if (!d.idea.trim()) return 'Descreva a ideia de presente.';
  for (const key of Object.keys(LIMITS) as (keyof Draft)[]) {
    if (d[key].trim().length > LIMITS[key]) return `O campo excede ${LIMITS[key]} caracteres.`;
  }
  if (d.url.trim() && !safeWebUrl(d.url)) return 'Use um link completo começando com http:// ou https://.';
  return null;
}


export function GiftsPage({ snapshot, userId, busy, onSave, onDelete, onError }: PageProps) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<Gift | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(() => !snapshot.gifts.some((g) => g.owner_id === userId));
  const [extraOpen, setExtraOpen] = useState(false);
  const locked = busy || pending;

  const mine = snapshot.gifts.filter((g) => g.owner_id === userId);
  const recipients = normalizeCategories(mine.map((g) => g.recipient));
  const recipientLabel = (value: string) => recipients.find((r) => normalKey(r) === normalKey(value)) ?? categoryLabel(value);
  const groups = new Map<string, { label: string; gifts: Gift[] }>();
  for (const g of [...mine].sort((a, b) => b.updated_at.localeCompare(a.updated_at))) {
    const key = normalKey(g.recipient);
    const entry = groups.get(key) ?? { label: recipientLabel(g.recipient), gifts: [] };
    entry.gifts.push(g);
    groups.set(key, entry);
  }
  const sortedGroups = [...groups.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label, 'pt-BR'));

  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });

  const resetForm = () => {
    setEditing(null);
    setDraft(emptyDraft);
    setFormError(null);
    setExtraOpen(false);
  };

  const startEdit = (g: Gift) => {
    if (g.owner_id !== userId) return;
    setEditing(g);
    setFormError(null);
    setConfirmDelete(null);
    setDraft({ recipient: g.recipient, idea: g.idea, occasion: g.occasion, url: g.url, note: g.note });
    setExtraOpen(!!(g.occasion || g.url || g.note));
    setFormOpen(true);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validate(draft);
    setFormError(problem);
    if (problem) {
      if (draft.url.trim() && !safeWebUrl(draft.url)) setExtraOpen(true);
      return;
    }
    const values: Record<string, unknown> = {
      recipient: recipientLabel(draft.recipient).slice(0, LIMITS.recipient),
      idea: draft.idea.trim(),
      occasion: draft.occasion.trim(),
      url: draft.url.trim() ? safeWebUrl(draft.url) : '',
      note: draft.note.trim(),
    };
    if (!editing) Object.assign(values, { group_id: snapshot.group.id, owner_id: userId });
    setPending(true);
    try {
      await onSave('gifts', values, editing ?? undefined);
      resetForm();
    } catch (err) {
      setFormError(`${errorMessage(err)} Seus dados continuam no formulário.`);
      onError(err);
    } finally {
      setPending(false);
    }
  };

  const remove = async (g: Gift) => {
    if (g.owner_id !== userId) return;
    setPending(true);
    try {
      await onDelete('gifts', g);
      setConfirmDelete(null);
      if (editing?.id === g.id) resetForm();
    } catch (err) {
      onError(err);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="sec-page sec-gifts-layout">
      <section className="sec-intro">
        <span className="sec-eyebrow">SÓ VOCÊ VÊ ESTA PÁGINA</span>
        <h1>CADERNO DE IDEIAS.</h1>
      </section>

      <p className="sec-private-badge" role="note">🔒 Privado: cada pessoa tem o próprio caderno. Nada daqui aparece para a outra pessoa, no calendário, nas compras ou em avisos.</p>

      <details className="sec-disclosure sec-card" open={formOpen} onToggle={(e) => setFormOpen(e.currentTarget.open)}>
        <summary>{editing ? `Editar ideia: ${editing.idea}` : 'Nova ideia'}</summary>
        <form className="form-grid sec-form sec-disclosure-body" onSubmit={submit} noValidate aria-label={editing ? 'Editar ideia' : 'Nova ideia'}>
          <label className="field">
            Para quem
            <input value={draft.recipient} onChange={set('recipient')} maxLength={LIMITS.recipient} required list="sec-gift-recipients" placeholder="Ex.: mãe" />
          </label>
          <datalist id="sec-gift-recipients">
            {recipients.map((r) => <option key={normalKey(r)} value={r} />)}
          </datalist>
          <label className="field">
            Ideia
            <input value={draft.idea} onChange={set('idea')} maxLength={LIMITS.idea} required placeholder="O que pode fazer a pessoa sorrir?" />
          </label>
          <details className="sec-disclosure" open={extraOpen} onToggle={(e) => setExtraOpen(e.currentTarget.open)}>
            <summary>Ocasião, link e observação <small>opcionais</small></summary>
            <div className="sec-disclosure-body">
              <label className="field">
                Ocasião
                <input value={draft.occasion} onChange={set('occasion')} maxLength={LIMITS.occasion} placeholder="Ex.: Natal, sem motivo" />
              </label>
              <label className="field">
                Link
                <input type="url" inputMode="url" value={draft.url} onChange={set('url')} maxLength={LIMITS.url} placeholder="https://…" aria-describedby="sec-gift-url-hint" />
              </label>
              <p id="sec-gift-url-hint" className="sec-small muted">Só links http:// ou https://. Nada é buscado automaticamente.</p>
              <label className="field">
                Observação
                <textarea value={draft.note} onChange={set('note')} maxLength={LIMITS.note} rows={3} placeholder="Tamanho, cor, onde viu…" />
              </label>
            </div>
          </details>
          {formError && <p className="sec-error" role="alert">{formError}</p>}
          <div className="sec-row-actions">
            <button type="submit" className="button primary sec-touch" disabled={locked}>{pending ? 'Salvando…' : editing ? 'Salvar alterações' : 'Guardar ideia'}</button>
            {editing && <button type="button" className="text-button sec-touch" onClick={resetForm}>Cancelar edição</button>}
          </div>
        </form>
      </details>

      {sortedGroups.length === 0 ? (
        <PetNote pet="lua"><p className="muted">Seu caderno está vazio. Anote a próxima ideia quando ela aparecer.</p></PetNote>
      ) : (
        <>
          <p className="sec-small muted">Abrir um link leva você ao site de destino, que fica sabendo do acesso (como endereço IP e navegador).</p>
          {sortedGroups.map(([key, group], index) => (
            <section key={key} className="sec-card sec-gift-group" aria-labelledby={`sec-gift-${index}`}>
              <h2 id={`sec-gift-${index}`}>{group.label} <span className="muted">({group.gifts.length})</span></h2>
              <ul className="sec-list">
                {group.gifts.map((g) => {
                  const href = g.url ? safeWebUrl(g.url) : null;
                  return (
                    <li key={g.id} className="sec-row sec-gift-row">
                      <div className="sec-row-text">
                        <strong>{g.idea}</strong>
                        {g.occasion && <small>Ocasião: {g.occasion}</small>}
                        {g.note && <p className="sec-note-text">{g.note}</p>}
                        {href && (
                          <a className="sec-link sec-touch" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Abrir link de ${g.idea} em nova aba (o site de destino recebe o acesso)`}>
                            Abrir link ↗ <small>{new URL(href).hostname}</small>
                          </a>
                        )}
                        {g.url && !href && <small className="sec-error">Link salvo não é http(s) e foi ocultado.</small>}
                      </div>
                      <div className="sec-row-actions">
                        <button type="button" className="secondary sec-touch" onClick={() => startEdit(g)} disabled={locked} aria-label={`Editar ideia ${g.idea}`}>Editar</button>
                        {confirmDelete === g.id ? (
                          <>
                            <button type="button" className="secondary sec-touch sec-danger" onClick={() => remove(g)} disabled={locked}>Confirmar exclusão</button>
                            <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(null)}>Cancelar</button>
                          </>
                        ) : (
                          <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(g.id)} disabled={locked} aria-label={`Excluir ideia ${g.idea}`}>Excluir</button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

export default GiftsPage;
