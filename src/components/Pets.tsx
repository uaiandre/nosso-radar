import type { ReactNode } from 'react';
import './pets.css';

export const PETS = [
  { id: 'saturno', name: 'Saturno' },
  { id: 'lua', name: 'Lua' },
  { id: 'orion', name: 'Orion' },
] as const;

export type PetId = (typeof PETS)[number]['id'];

export const petSrc = (pet: PetId) => `${import.meta.env.BASE_URL}pets/${pet}.png`;

// FNV-1a: same key gives the same cat on every device, and near-identical UUIDs still spread across the three.
export function petFor(key: string): PetId {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 16;
  return PETS[(hash >>> 0) % PETS.length].id;
}

export function PetArt({ pet, size = 48, eager = false }: { pet: PetId; size?: number; eager?: boolean }) {
  return (
    <img className="pet-art" src={petSrc(pet)} alt="" aria-hidden="true" width={size} height={size}
      loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} data-pet={pet} />
  );
}

export function PetTrio({ size = 56 }: { size?: number }) {
  return <span className="pet-trio" aria-hidden="true">{PETS.map((p) => <PetArt key={p.id} pet={p.id} size={size} eager />)}</span>;
}

export function PetNote({ pet, children }: { pet: PetId; children: ReactNode }) {
  return <div className="pet-note"><PetArt pet={pet} size={48} />{children}</div>;
}
