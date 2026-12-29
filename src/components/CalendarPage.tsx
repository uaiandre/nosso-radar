import { FormEvent, useMemo, useState } from 'react';
import type { PageProps, RadarEvent, SpecialDate } from '../lib/types';
import { dateLabel, specialDateInYear, todaySP } from '../lib/domain';
import './secondary.css';
import { PetNote } from './Pets';

type Props = PageProps & { onOpenEvent: (id: string) => void };

const WEEKDAYS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

interface DateDraft { title: string; day: string; month: string; start_year: string; }
const emptyDraft: DateDraft = { title: '', day: '', month: '', start_year: '' };

function isShiftedLeap(date: SpecialDate, year: number): boolean {
  return date.month === 2 && date.day === 29 && daysInMonth(year, 2) === 28;
}

function validateDraft(d: DateDraft, currentYear: number): string | null {
  const title = d.title.trim();
  const day = Number(d.day);
  const month = Number(d.month);
  if (!title) return 'Informe o nome da data.';
  if (title.length > 120) return 'O nome pode ter até 120 caracteres.';
  if (!Number.isInteger(month) || month < 1 || month > 12) return 'Escolha o mês.';
  // 2000 is a leap year, so 29/02 is accepted as a valid annual date.
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(2000, month)) return 'Esse dia não existe no mês escolhido.';
  if (d.start_year.trim()) {
    const y = Number(d.start_year);
    if (!Number.isInteger(y) || y < 1900 || y > currentYear) return `O ano inicial deve estar entre 1900 e ${currentYear}.`;
    if (month === 2 && day === 29 && daysInMonth(y, 2) === 28) return `${y} não foi bissexto; 29/02 não existiu nesse ano.`;
  }
  return null;
}

export function CalendarPage({ snapshot, userId, busy, onSave, onDelete, onError, onOpenEvent }: Props) {
  const today = todaySP();
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(today.slice(5, 7)));
  const [selected, setSelected] = useState(today);
  const [draft, setDraft] = useState<DateDraft>(emptyDraft);
  const [editing, setEditing] = useState<SpecialDate | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const currentYear = Number(today.slice(0, 4));
  const locked = busy || pending;

  const dated = useMemo(
    () => snapshot.events.filter((e): e is RadarEvent & { date: string } => !e.archived && !!e.date),
    [snapshot.events],
  );

  const specialsInView = useMemo(() => {
    const map = new Map<string, SpecialDate[]>();
    for (const sd of snapshot.dates) {
      const when = specialDateInYear(sd, year);
      if (when && Number(when.slice(5, 7)) === month) map.set(when, [...(map.get(when) ?? []), sd]);
    }
    return map;
  }, [snapshot.dates, year, month]);

  const selectedYear = Number(selected.slice(0, 4));
  const dayEvents = dated
    .filter((e) => e.date === selected)
    .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  const daySpecials = snapshot.dates.filter((sd) => specialDateInYear(sd, selectedYear) === selected);
  const agenda = dated
    .filter((e) => e.status === 'Combinado' && e.date >= today)
    .sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? '')));

  const upcomingSpecials = snapshot.dates
    .map((sd) => {
      let when = specialDateInYear(sd, currentYear);
      if (!when || when < today) when = specialDateInYear(sd, currentYear + 1);
      return { sd, when };
    })
    .sort((a, b) => (a.when ?? '9999').localeCompare(b.when ?? '9999'));

  const moveMonth = (delta: number) => {
    const total = year * 12 + (month - 1) + delta;
    setYear(Math.floor(total / 12));
    setMonth((total % 12) + 1);
  };

  const goToday = () => {
    setYear(currentYear);
    setMonth(Number(today.slice(5, 7)));
    setSelected(today);
  };

  const startEdit = (sd: SpecialDate) => {
    setEditing(sd);
    setFormError(null);
    setDraft({ title: sd.title, day: String(sd.day), month: String(sd.month), start_year: sd.start_year ? String(sd.start_year) : '' });
  };

  const nextSpecial = upcomingSpecials.find(({ when }) => when);

  const resetForm = () => {
    setEditing(null);
    setDraft(emptyDraft);
    setFormError(null);
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const problem = validateDraft(draft, currentYear);
    setFormError(problem);
    if (problem) return;
    const values: Record<string, unknown> = {
      title: draft.title.trim(),
      day: Number(draft.day),
      month: Number(draft.month),
      start_year: draft.start_year.trim() ? Number(draft.start_year) : null,
    };
    if (!editing) Object.assign(values, { group_id: snapshot.group.id, author_id: userId });
    setPending(true);
    try {
      await onSave('special_dates', values, editing ?? undefined);
      resetForm();
    } catch (err) {
      setFormError('Não foi possível salvar. Seus dados continuam no formulário.');
      onError(err);
    } finally {
      setPending(false);
    }
  };

  const remove = async (sd: SpecialDate) => {
    setPending(true);
    try {
      await onDelete('special_dates', sd);
      setConfirmDelete(null);
      if (editing?.id === sd.id) resetForm();
    } catch (err) {
      onError(err);
    } finally {
      setPending(false);
    }
  };

  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = daysInMonth(year, month);
  const monthName = MONTHS[month - 1];
  const cells = [];
  for (let i = 0; i < first; i++) cells.push(<span key={`pad-${i}`} aria-hidden="true" />);
  for (let day = 1; day <= count; day++) {
    const date = isoDate(year, month, day);
    const evCount = dated.filter((e) => e.date === date).length;
    const spCount = specialsInView.get(date)?.length ?? 0;
    const parts = [`${day} de ${monthName} de ${year}`];
    if (date === today) parts.push('hoje');
    if (evCount) parts.push(evCount === 1 ? '1 evento' : `${evCount} eventos`);
    if (spCount) parts.push(spCount === 1 ? '1 data especial' : `${spCount} datas especiais`);
    cells.push(
      <button
        key={date}
        type="button"
        className={['sec-day', date === selected && 'is-selected', date === today && 'is-today', evCount && 'has-event', spCount && 'has-special'].filter(Boolean).join(' ')}
        aria-pressed={date === selected}
        aria-label={parts.join(', ')}
        onClick={() => setSelected(date)}
      >
        {day}
      </button>,
    );
  }

  const eventItem = (e: RadarEvent & { date: string }) => (
    <li key={e.id}>
      <button type="button" className="sec-agenda-item" onClick={() => onOpenEvent(e.id)}>
        <span className="sec-date-tile" aria-hidden="true">
          {e.date.slice(8)}
          <small>{e.date.slice(5, 7)}/{e.date.slice(0, 4)}</small>
        </span>
        <span className="sec-agenda-text">
          <strong>{e.title}</strong>
          <span>{dateLabel(e.date)} · {e.time || 'Dia inteiro'} · {e.status}</span>
        </span>
      </button>
    </li>
  );

  return (
    <div className="sec-page">
      <section className="sec-intro">
        <span className="sec-eyebrow">UM TEMPO PRA NÓS</span>
        <h1>OS DIAS GANHAM EVENTOS.</h1>
        <p className="muted">Sem preencher todos os espaços. Só reservar os que fazem sentido.</p>
      </section>

      <div className="sec-calendar-layout">
        <section className="sec-calendar-box" aria-labelledby="sec-month-title">
          <div className="sec-month-control">
            <button type="button" className="sec-icon-button" onClick={() => moveMonth(-1)} aria-label="Mês anterior">‹</button>
            <h2 id="sec-month-title" aria-live="polite">{monthName.toUpperCase()} {year}</h2>
            <button type="button" className="sec-icon-button" onClick={() => moveMonth(1)} aria-label="Próximo mês">›</button>
          </div>
          <div className="sec-weekdays" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
          <div className="sec-days">{cells}</div>
          <div className="sec-legend">
            <span><i className="sec-dot sec-dot-event" aria-hidden="true" /> Evento com data</span>
            <span><i className="sec-dot sec-dot-special" aria-hidden="true" /> Data especial</span>
            <button type="button" className="text-button" onClick={goToday}>Ir para hoje</button>
          </div>
        </section>

        <div className="sec-calendar-side">
          <section aria-labelledby="sec-day-title">
            <h2 id="sec-day-title">{dateLabel(selected)}</h2>
            {daySpecials.length > 0 && (
              <ul className="sec-list">
                {daySpecials.map((sd) => (
                  <li key={sd.id} className="sec-special-chip">
                    <span aria-hidden="true">✦</span>
                    <span>
                      <strong>{sd.title}</strong>
                      {sd.start_year && <small> · desde {sd.start_year}</small>}
                      {isShiftedLeap(sd, selectedYear) && <small className="sec-note"> · 29/02 lembrado em 28/02 porque {selectedYear} não é bissexto</small>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {dayEvents.length > 0 ? (
              <ul className="sec-list">{dayEvents.map(eventItem)}</ul>
            ) : (
              <p className="muted">Nenhum evento neste dia. O espaço também pode ficar livre.</p>
            )}
          </section>

          <section aria-labelledby="sec-agenda-title">
            <h2 id="sec-agenda-title" className="sec-label">PRÓXIMOS COMBINADOS</h2>
            {agenda.length > 0 ? (
              <ul className="sec-list">{agenda.map(eventItem)}</ul>
            ) : (
              <p className="muted">Quando vocês combinarem uma data, ela aparece aqui.</p>
            )}
            <p className="sec-small muted">Datas no fuso de São Paulo. Só eventos com status Combinado entram aqui; nenhuma data é combinada automaticamente.</p>
          </section>
        </div>
      </div>

      <section className="sec-card sec-specials" aria-labelledby="sec-specials-title">
        <h2 id="sec-specials-title" className="sec-label">DATAS ESPECIAIS DO CASAL</h2>
        <p className="sec-small muted">
          {nextSpecial?.when ? `Próxima: ${nextSpecial.sd.title} em ${dateLabel(nextSpecial.when)}. ` : ''}
          Compartilhadas entre vocês dois e repetidas todo ano. Não criam eventos, não viram Combinado e não marcam Topo!.
        </p>

        <details className="sec-disclosure" open={manageOpen} onToggle={(e) => setManageOpen(e.currentTarget.open)}>
          <summary>Gerenciar datas especiais <small>{snapshot.dates.length === 1 ? '1 data' : `${snapshot.dates.length} datas`}</small></summary>
          <div className="sec-disclosure-body">
            <p className="sec-small muted">Quem nasceu ou começou em 29/02 aparece em 28/02 nos anos que não são bissextos.</p>
            {upcomingSpecials.length > 0 ? (
              <ul className="sec-list">
                {upcomingSpecials.map(({ sd, when }) => (
                  <li key={sd.id} className="sec-row">
                    <div className="sec-row-text">
                      <strong>{sd.title}</strong>
                      <small>
                        {pad(sd.day)}/{pad(sd.month)} todo ano{sd.start_year ? ` · desde ${sd.start_year}` : ''}
                        {when ? ` · próxima: ${dateLabel(when)}` : ''}
                        {when && sd.month === 2 && sd.day === 29 && when.endsWith('-02-28') ? ' (28/02, ano não bissexto)' : ''}
                      </small>
                    </div>
                    <div className="sec-row-actions">
                      <button type="button" className="secondary sec-touch" onClick={() => startEdit(sd)} disabled={locked} aria-label={`Editar ${sd.title}`}>Editar</button>
                      {confirmDelete === sd.id ? (
                        <>
                          <button type="button" className="secondary sec-touch sec-danger" onClick={() => remove(sd)} disabled={locked}>Confirmar exclusão</button>
                          <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(null)}>Cancelar</button>
                        </>
                      ) : (
                        <button type="button" className="text-button sec-touch" onClick={() => setConfirmDelete(sd.id)} disabled={locked} aria-label={`Excluir ${sd.title}`}>Excluir</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <PetNote pet="saturno"><p className="muted">Nenhuma data especial cadastrada ainda. Vocês escolhem quais datas guardar.</p></PetNote>
            )}

            <form className="form-grid sec-form" onSubmit={submit} noValidate aria-labelledby="sec-special-form-title">
              <h3 id="sec-special-form-title">{editing ? `Editar “${editing.title}”` : 'Nova data especial'}</h3>
              <label className="field">
                Nome da data
                <input value={draft.title} maxLength={120} required onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Ex.: dia em que nos conhecemos" />
              </label>
              <div className="sec-form-pair">
                <label className="field">
                  Dia
                  <input type="number" inputMode="numeric" min={1} max={31} required value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />
                </label>
                <label className="field">
                  Mês
                  <select required value={draft.month} onChange={(e) => setDraft({ ...draft, month: e.target.value })}>
                    <option value="">Escolha</option>
                    {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </select>
                </label>
              </div>
              <label className="field">
                Ano inicial (opcional)
                <input type="number" inputMode="numeric" min={1900} max={currentYear} value={draft.start_year} onChange={(e) => setDraft({ ...draft, start_year: e.target.value })} aria-describedby="sec-start-year-hint" />
              </label>
              <p id="sec-start-year-hint" className="sec-small muted">Com ano inicial, a data só aparece a partir dele.</p>
              {formError && <p className="sec-error" role="alert">{formError}</p>}
              <div className="sec-row-actions">
                <button type="submit" className="button primary sec-touch" disabled={locked}>{pending ? 'Salvando…' : editing ? 'Salvar alterações' : 'Adicionar data especial'}</button>
                {editing && <button type="button" className="text-button sec-touch" onClick={resetForm}>Cancelar edição</button>}
              </div>
            </form>
          </div>
        </details>
      </section>
    </div>
  );
}

export default CalendarPage;
