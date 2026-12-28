import {useId, useRef, useState, type ChangeEvent} from 'react';
import type {Snapshot} from '../lib/types';
import {supabase} from '../lib/supabase';
import {
  inspectLegacyBackup, parseLegacyPlaces, suggestLegacyAuthorMap, LegacyImportError, LEGACY_AUTHORS,
  type LegacyAuthor, type LegacyAuthorMap,
} from '../lib/legacy';
import {errorMessage} from '../lib/domain';
import {RadarApiError, sanitizeError} from '../lib/api';
import {
  authorName, backupFileName, buildBackup, detectBackupKind, legacyPreview, parseImportResult,
  validateLegacyPayload, MAX_IMPORT_BYTES, type ImportResult, type LegacyPreview,
} from '../lib/backup';
import {RadarDialog} from './PlaceEditor';
import './secondary.css';

interface Props {
  snapshot: Snapshot;
  userId: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onError: (error: unknown) => void;
}

interface LoadedFile { name: string; text: string; }
interface Selection { preview: LegacyPreview; warnings: string[]; withCoordinates: number; }

const problemText = (error: unknown) =>
  error instanceof LegacyImportError ? error.problems.join(' · ') : errorMessage(error);

export function DataPanel({snapshot, userId, onClose, onRefresh, onError}: Props) {
  const titleId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const groupId = snapshot.group.id;
  const groupProfiles = snapshot.profiles.filter((p) => p.group_id === groupId);
  const [exportNote, setExportNote] = useState('');
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [authorMap, setAuthorMap] = useState<LegacyAuthorMap>(() => suggestLegacyAuthorMap(snapshot.profiles, groupId));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const ownGifts = snapshot.gifts.filter((g) => g.owner_id === userId).length;

  function exportBackup() {
    setExportNote('');
    try {
      const now = new Date();
      const blob = new Blob([JSON.stringify(buildBackup(snapshot, userId, now), null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backupFileName(now);
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setExportNote('Backup criado e download solicitado ao navegador. Confira se o arquivo apareceu nos seus downloads.');
    } catch (error) {
      onError(error);
    }
  }

  function inspect(text: string, map: LegacyAuthorMap): Selection {
    const inspection = inspectLegacyBackup(text, snapshot.profiles, groupId, map);
    const records = validateLegacyPayload(inspection.rows, snapshot.profiles, groupId);
    return {preview: legacyPreview(records, snapshot.places, snapshot.profiles), warnings: inspection.warnings, withCoordinates: inspection.withCoordinates};
  }

  function analyze(loaded: LoadedFile, map: LegacyAuthorMap) {
    setSelection(null); setProblem(''); setConfirmed(false);
    try { setSelection(inspect(loaded.text, map)); } catch (error) { setProblem(problemText(error)); }
  }

  function resetImport() {
    setFile(null); setSelection(null); setNotice(''); setProblem(''); setConfirmed(false); setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function chooseFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    setFile(null); setSelection(null); setNotice(''); setProblem(''); setConfirmed(false); setResult(null);
    if (!chosen) return;
    if (chosen.size > MAX_IMPORT_BYTES) { setProblem('Arquivo grande demais para um backup do Nosso Radar (limite 8 MB).'); return; }
    try {
      const text = await chosen.text();
      const kind = detectBackupKind(text);
      if (kind.kind === 'schema2') {
        setNotice('NÃO SUPORTADO: restaurar um backup completo do app novo ainda não está disponível aqui. Nada foi alterado. Guarde o arquivo; a restauração será feita por um processo administrativo futuro.');
        return;
      }
      if (kind.kind !== 'legacy') { setProblem(kind.reason); return; }
      const loaded = {name: chosen.name, text};
      setFile(loaded);
      analyze(loaded, authorMap);
    } catch (error) {
      setProblem(problemText(error));
    }
  }

  function chooseAuthor(name: LegacyAuthor, id: string) {
    const map = {...authorMap, [name]: id || undefined};
    setAuthorMap(map);
    if (file) analyze(file, map);
  }

  async function runImport() {
    if (!file || !selection || !confirmed || working) return;
    if (!supabase) { setProblem('Supabase não configurado; nada foi enviado.'); return; }
    setWorking(true); setProblem('');
    try {
      const fresh = validateLegacyPayload(parseLegacyPlaces(file.text, snapshot.profiles, groupId, authorMap), snapshot.profiles, groupId);
      const again = legacyPreview(fresh, snapshot.places, snapshot.profiles);
      const ids = (list: LegacyPreview['all']) => list.map((r) => `${r.legacy_id}:${r.author_id}`).join(',');
      if (ids(again.all) !== ids(selection.preview.all) || ids(again.existing) !== ids(selection.preview.existing)) {
        setSelection({...selection, preview: again}); setConfirmed(false);
        throw new Error('Os dados mudaram desde a prévia. Confira as novas contagens e confirme de novo.');
      }
      // Send only new IDs; places edited after import stay untouched. The RPC still rejects concurrent ID conflicts.
      const {data, error, status} = await supabase.rpc('import_legacy_places', {p_group_id: groupId, p_places: again.toImport});
      if (error) {
        if (error.code === '23505') {
          throw new RadarApiError('validation', 'Um lugar com o mesmo ID antigo já existe no app com dados diferentes. Nada foi importado; confira antes de tentar de novo.', error.code);
        }
        const safe = sanitizeError(error, status);
        // The global 15s fetch timeout aborts only the client side; the server may have committed.
        if (safe.kind === 'timeout' || safe.kind === 'network') {
          void onRefresh().catch(() => {});
          throw new RadarApiError(safe.kind, 'Resultado incerto: a resposta do servidor não chegou e a importação pode ter sido aplicada. Atualize e confira as contagens antes de repetir; lugares já presentes não são reenviados após atualizar a prévia.', safe.code);
        }
        if (['auth', 'permission', 'membership'].includes(safe.kind)) void onRefresh().catch(() => {});
        throw safe;
      }
      const parsed = parseImportResult(data);
      setResult({imported: parsed.imported, skipped: parsed.skipped + again.existing.length});
      setFile(null); setSelection(null); setConfirmed(false);
      if (fileRef.current) fileRef.current.value = '';
      try { await onRefresh(); } catch (refreshError) { onError(refreshError); }
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setWorking(false);
    }
  }

  const preview = selection?.preview;
  return (
    <RadarDialog labelledBy={titleId} onClose={() => { if (!working) onClose(); }} className="sec-data-panel">
      <div className="sec-row-actions">
        <h2 id={titleId}>Backup e importação</h2>
        <button type="button" className="text-button sec-touch" onClick={onClose} disabled={working}>Fechar</button>
      </div>

      <section aria-labelledby={`${titleId}-export`}>
        <h3 id={`${titleId}-export`} className="sec-label">Exportar backup</h3>
        <p className="sec-small muted">
          Gera um arquivo de texto (JSON) com os dados compartilhados do casal e somente os seus {ownGifts} presente(s). Presentes do outro perfil, e-mail, sessão, chaves e fotos não entram.
        </p>
        <p className="sec-small"><strong>Arquivo privado e legível:</strong> qualquer pessoa com ele vê seus presentes e os lugares do casal. Guarde em local seguro e não compartilhe.</p>
        <div className="sec-row-actions">
          <button type="button" className="button primary sec-touch" onClick={exportBackup} disabled={working}>Exportar backup</button>
        </div>
        {exportNote && <p className="sec-small muted" role="status">{exportNote}</p>}
      </section>

      <section aria-labelledby={`${titleId}-import`}>
        <h3 id={`${titleId}-import`} className="sec-label">Importar lugares do backup antigo</h3>
        <p className="sec-small muted">Aceita apenas o backup antigo de lugares. Nada é enviado antes da sua confirmação; o arquivo original não é alterado.</p>
        <label className="field">
          Arquivo de backup antigo (.json)
          <input ref={fileRef} type="file" accept="application/json,.json" onChange={chooseFile} disabled={working} />
        </label>

        {notice && <p className="sec-small" role="status">{notice}</p>}

        {file && (
          <fieldset className="sec-card" disabled={working}>
            <legend className="sec-label">Autoria do backup antigo</legend>
            <p className="sec-small muted">Escolha qual perfil deste casal corresponde a cada nome do backup antigo.</p>
            {LEGACY_AUTHORS.map((name) => (
              <label key={name} className="field">
                {name}
                <select value={authorMap[name] ?? ''} onChange={(e) => chooseAuthor(name, e.target.value)}>
                  <option value="">Escolha o perfil</option>
                  {groupProfiles.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name || 'Perfil sem nome'}</option>)}
                </select>
              </label>
            ))}
          </fieldset>
        )}

        {preview && selection && (
          <div className="sec-card" aria-live="polite">
            <p className="sec-small">
              <strong>{file?.name}</strong>: {preview.all.length} lugar(es) no arquivo, {preview.toImport.length} novo(s)
              {preview.existing.length ? `, ${preview.existing.length} com ID antigo já presente no app (não serão reenviados nem sobrescritos; confira se são os lugares esperados)` : ''}.
            </p>
            {preview.byAuthor.length > 0 && (
              <p className="sec-small muted">Autoria: {preview.byAuthor.map((a) => `${a.name} (${a.count})`).join(', ')}.</p>
            )}
            <p className="sec-small muted">{selection.withCoordinates} lugar(es) do arquivo têm localização no mapa.</p>
            {selection.warnings.map((w) => <p key={w} className="sec-small">Aviso: {w}</p>)}
            <ul className="sec-list">
              {preview.all.map((p) => (
                <li key={p.legacy_id} className="sec-small">
                  #{p.legacy_id} · {p.title} · {p.type || 'sem tipo'} · {authorName(p.author_id, snapshot.profiles)}
                  {p.lat !== null ? ' · com localização' : ''}{preview.existing.includes(p) ? ' · já no app' : ''}
                </li>
              ))}
            </ul>
            <label className="sec-small">
              <input type="checkbox" checked={confirmed} disabled={working} onChange={(e) => setConfirmed(e.target.checked)} />{' '}
              Li os avisos e confirmo importar {preview.toImport.length} lugar(es) novo(s) ao Nosso Radar, mantendo autoria e IDs antigos. Os {preview.existing.length} já presentes permanecem como estão.
            </label>
            <div className="sec-row-actions">
              <button type="button" className="button primary sec-touch" disabled={!confirmed || working} onClick={runImport}>
                {working ? 'Importando…' : 'Importar lugares'}
              </button>
              <button type="button" className="text-button sec-touch" disabled={working} onClick={resetImport}>Cancelar</button>
            </div>
          </div>
        )}

        {problem && <p className="sec-error" role="alert">{problem}</p>}
        {result && (
          <p className="sec-small" role="status">
            Importação confirmada pelo servidor: {result.imported} lugar(es) importado(s){result.skipped ? `, ${result.skipped} ignorado(s) por já existirem` : ''}.
          </p>
        )}
      </section>
    </RadarDialog>
  );
}
