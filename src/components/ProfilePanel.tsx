import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { sniffImageType, sanitizeError, AVATAR_MAX_BYTES } from '../lib/api';
import { RadarDialog } from './PlaceEditor';
import type { Snapshot } from '../lib/types';

interface Props {
  snapshot: Snapshot;
  userId: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onError: (error: unknown) => void;
}

const PREVIEW = 240;
const OUTPUT = 512;
const MAX_NAME = 60;
const MAX_SOURCE_PIXELS = 9_000_000;
const SOURCE_MAX_BYTES = 5 * 1024 * 1024;

const AVATAR_ERRORS: Record<string, string> = {
  origin_not_allowed: 'Este endereço do app não está autorizado a enviar fotos. Nada foi alterado.',
  unauthorized: 'Sua sessão expirou. Entre de novo; nada foi alterado.',
  forbidden: 'Sua conta não tem perfil neste casal. Nada foi alterado.',
  payload_too_large: 'A foto passou de 5 MB. Escolha uma imagem menor.',
  invalid_request: 'O envio não foi aceito pelo servidor. Nada foi alterado.',
  unsupported_image: 'O servidor não conseguiu ler a imagem. Use JPG, PNG ou WebP sem animação.',
  image_dimensions: 'A imagem enviada excedeu o limite de processamento do servidor. Escolha outra foto ou recorte-a antes de enviar.',
  conflict: 'Sua foto foi alterada em outro aparelho ao mesmo tempo. Atualize os dados antes de tentar de novo.',
};

interface Crop { zoom: number; x: number; y: number; }
const CENTER: Crop = { zoom: 1, x: 0, y: 0 };

// Cover-fit the image in a square, then shift within the overflow; x/y in [-1, 1].
function drawCrop(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number, crop: Crop) {
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight) * crop.zoom;
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  const left = (size - w) / 2 - crop.x * ((w - size) / 2);
  const top = (size - h) / 2 - crop.y * ((h - size) / 2);
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, left, top, w, h);
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function avatarErrorMessage(error: unknown): Promise<string | null> {
  if (!(error instanceof FunctionsHttpError)) return null;
  try {
    const body = await (error.context as Response).json();
    const code = typeof body?.error === 'string' ? body.error : '';
    return AVATAR_ERRORS[code] ?? null;
  } catch {
    return null;
  }
}

export function ProfilePanel({ snapshot, userId, onClose, onRefresh, onError }: Props) {
  const me = snapshot.profiles.find((p) => p.user_id === userId) ?? null;
  const [name, setName] = useState(me?.display_name ?? '');
  const [nameMsg, setNameMsg] = useState<string | null>(null);
  const [avatarMsg, setAvatarMsg] = useState<string | null>(null);
  const [pending, setPending] = useState<'name' | 'upload' | 'delete' | null>(null);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState<Crop>(CENTER);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const urlRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const releaseUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, []);
  useEffect(() => releaseUrl, [releaseUrl]);

  useEffect(() => {
    const canvas = previewRef.current;
    const ctx = canvas?.getContext('2d');
    if (source && ctx) drawCrop(ctx, source, PREVIEW, crop);
  }, [source, crop]);

  const clearSource = () => {
    releaseUrl();
    setSource(null);
    setCrop(CENTER);
    if (fileRef.current) fileRef.current.value = '';
  };

  if (!me) {
    return (
      <RadarDialog labelledBy="profile-title" onClose={onClose}>
        <h2 id="profile-title" className="sec-label">PERFIL</h2>
        <p className="sec-error" role="alert">Seu perfil não foi encontrado neste casal.</p>
        <button type="button" className="secondary" onClick={onClose}>Fechar</button>
      </RadarDialog>
    );
  }

  const client = supabase;
  const locked = pending !== null || !client;

  async function saveName(e: FormEvent) {
    e.preventDefault();
    const value = name.trim();
    setNameMsg(null);
    if (!value) { setNameMsg('Informe um nome.'); return; }
    if (value.length > MAX_NAME) { setNameMsg(`O nome pode ter até ${MAX_NAME} caracteres.`); return; }
    if (/[\u0000-\u001f\u007f]/.test(value)) { setNameMsg('O nome tem caracteres não permitidos.'); return; }
    if (!client) return;
    setPending('name');
    try {
      const { error } = await client.from('profiles').update({ display_name: value }).eq('user_id', userId).select().single();
      if (error) throw error;
      setNameMsg('Nome salvo.');
      try { await onRefresh(); } catch { setNameMsg('Nome salvo no banco; não foi possível atualizar a tela. Use Atualizar.'); }
    } catch (error) {
      const safe = sanitizeError(error);
      if (['auth', 'permission', 'membership'].includes(safe.kind)) void onRefresh().catch(() => {});
      onError(safe);
    } finally {
      setPending(null);
    }
  }

  async function chooseFile(file: File | undefined) {
    setAvatarMsg(null);
    clearSource();
    if (!file) return;
    if (file.size === 0 || file.size > SOURCE_MAX_BYTES) { setAvatarMsg('Escolha uma imagem de até 5 MB.'); return; }
    if (!(await sniffImageType(file))) { setAvatarMsg('Use uma foto JPG, PNG ou WebP.'); return; }
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (urlRef.current !== url) return;
      if (img.naturalWidth > 3000 || img.naturalHeight > 3000 || img.naturalWidth * img.naturalHeight > MAX_SOURCE_PIXELS) { clearSource(); setAvatarMsg('A imagem é grande demais (até 3000 px por lado e 9 MP).'); return; }
      setSource(img);
    };
    img.onerror = () => { if (urlRef.current === url) { clearSource(); setAvatarMsg('Não foi possível abrir esta imagem.'); } };
    img.src = url;
  }

  async function invokeAvatar(body: FormData, kind: 'upload' | 'delete', done: string) {
    if (!client) return;
    setPending(kind);
    setAvatarMsg(null);
    try {
      const { error } = await client.functions.invoke('avatar', { body });
      if (error) {
        const message = await avatarErrorMessage(error);
        if (!message) throw sanitizeError(error, error instanceof FunctionsHttpError ? (error.context as Response).status : undefined);
        setAvatarMsg(message);
        if (error instanceof FunctionsHttpError && [401, 403].includes((error.context as Response).status)) void onRefresh().catch(() => {});
        if (error instanceof FunctionsHttpError && (error.context as Response).status === 409) await onRefresh();
        return;
      }
      clearSource();
      setConfirmRemove(false);
      setAvatarMsg(done);
      try { await onRefresh(); } catch { setAvatarMsg(`${done} Não foi possível atualizar a tela. Use Atualizar.`); }
    } catch (error) {
      const safe = sanitizeError(error);
      if (['auth', 'permission', 'membership'].includes(safe.kind)) void onRefresh().catch(() => {});
      onError(safe);
    } finally {
      setPending(null);
    }
  }

  async function upload() {
    if (!source) return;
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setAvatarMsg('Este navegador não consegue preparar a foto.'); return; }
    drawCrop(ctx, source, OUTPUT, crop);
    let blob = await toBlob(canvas, 'image/webp', 0.9);
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', 0.9);
    if (!blob || blob.size > AVATAR_MAX_BYTES) { setAvatarMsg('Não foi possível preparar a foto.'); return; }
    const body = new FormData();
    body.append('action', 'upload');
    body.append('file', blob, blob.type === 'image/webp' ? 'avatar.webp' : 'avatar.jpg');
    await invokeAvatar(body, 'upload', 'Foto atualizada.');
  }

  async function remove() {
    const body = new FormData();
    body.append('action', 'delete');
    await invokeAvatar(body, 'delete', 'Foto removida.');
  }

  const slider = (key: keyof Crop, label: string, min: number, max: number) => (
    <label className="field">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={0.01} value={crop[key]} disabled={locked}
        onChange={(e) => setCrop((c) => ({ ...c, [key]: Number(e.target.value) }))} />
    </label>
  );

  return (
    <RadarDialog labelledBy="profile-title" onClose={() => { if (pending === null) onClose(); }} className="profile-dialog">
      <section className="sec-intro">
        <span className="sec-eyebrow">SÓ O CASAL VÊ</span>
        <h2 id="profile-title">Seu perfil</h2>
        <p className="muted">Você só altera o próprio nome e a própria foto. A foto fica em armazenamento privado e só é lida por vocês dois com login.</p>
      </section>

      {!client && <p className="sec-error" role="alert">O app não está configurado para o servidor; nada pode ser salvo.</p>}

      <form className="form-grid sec-form sec-card" onSubmit={saveName} noValidate aria-labelledby="profile-name-title">
        <h3 id="profile-name-title" className="sec-label">NOME</h3>
        <label className="field">
          <span>Como aparece para o casal</span>
          <input value={name} maxLength={MAX_NAME} autoComplete="nickname" disabled={locked} onChange={(e) => setName(e.target.value)} />
        </label>
        {name.trim() !== me.display_name && pending === null && <p className="sec-small muted">Nome salvo agora: {me.display_name}</p>}
        {nameMsg && <p className="sec-small" role="status">{nameMsg}</p>}
        <div className="sec-row-actions">
          <button type="submit" className="primary" disabled={locked || name.trim() === me.display_name}>{pending === 'name' ? 'Salvando…' : 'Salvar nome'}</button>
        </div>
      </form>

      <section className="form-grid sec-form sec-card" aria-labelledby="profile-avatar-title">
        <h3 id="profile-avatar-title" className="sec-label">FOTO</h3>
        <p className="sec-small muted">{me.avatar_path ? 'Você tem uma foto salva.' : 'Sem foto: suas iniciais aparecem no lugar.'} A foto é recortada em quadrado e o servidor a regrava em 512 px, sem dados de localização ou câmera.</p>
        <label className="field">
          <span>Escolher foto (JPG, PNG ou WebP, até 5 MB)</span>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={locked} onChange={(e) => void chooseFile(e.target.files?.[0])} />
        </label>
        {source && (
          <>
            <canvas ref={previewRef} width={PREVIEW} height={PREVIEW} className="profile-crop-preview" role="img" aria-label="Prévia do recorte da foto" style={{ borderRadius: '50%', maxWidth: '100%' }} />
            {slider('zoom', 'Zoom', 1, 4)}
            {slider('x', 'Horizontal', -1, 1)}
            {slider('y', 'Vertical', -1, 1)}
            <div className="sec-row-actions">
              <button type="button" className="primary" disabled={locked} onClick={() => void upload()}>{pending === 'upload' ? 'Enviando…' : 'Usar esta foto'}</button>
              <button type="button" className="secondary" disabled={locked} onClick={() => setCrop(CENTER)}>Centralizar</button>
              <button type="button" className="secondary" disabled={locked} onClick={clearSource}>Cancelar</button>
            </div>
          </>
        )}
        {me.avatar_path && !source && (
          <div className="sec-row-actions">
            {confirmRemove ? (
              <>
                <button type="button" className="primary" disabled={locked} onClick={() => void remove()}>{pending === 'delete' ? 'Removendo…' : 'Confirmar remoção'}</button>
                <button type="button" className="secondary" disabled={locked} onClick={() => setConfirmRemove(false)}>Manter foto</button>
              </>
            ) : (
              <button type="button" className="secondary" disabled={locked} onClick={() => setConfirmRemove(true)}>Remover foto</button>
            )}
          </div>
        )}
        {avatarMsg && <p className="sec-small" role="status">{avatarMsg}</p>}
      </section>

      <div className="sec-row-actions">
        <button type="button" className="secondary" disabled={pending !== null} onClick={onClose}>Fechar</button>
      </div>
    </RadarDialog>
  );
}
