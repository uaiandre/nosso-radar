import type {SpecialDate} from './types';
export const todaySP = () => {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
export function dateLabel(value:string|null):string {
  if(!value)return 'Sem data';
  const day=value.slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return 'Data inválida';
  return `${day.slice(8,10)}/${day.slice(5,7)}/${day.slice(0,4)}`;
}
export function specialDateInYear(value:SpecialDate,year:number):string|null {
  if(!Number.isInteger(year)||year<1||year>9999||value.start_year&&year<value.start_year)return null;
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const limits=[31,29,31,30,31,30,31,31,30,31,30,31];
  if(!Number.isInteger(value.month)||value.month<1||value.month>12||!Number.isInteger(value.day)||value.day<1||value.day>limits[value.month-1])return null;
  const day=value.month===2&&value.day===29&&!leap?28:value.day;
  return `${String(year).padStart(4,'0')}-${String(value.month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
export function safeWebUrl(value:string):string|null {
  try {const u=new URL(value.trim());return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
export const money=(value:number|null):string=>value===null?'Não informado':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
export function errorMessage(error:unknown):string {
  const candidate=error instanceof Error?error.message:typeof error==='string'?error:'';
  if(/fetch|network|timeout|aborted/i.test(candidate))return 'Não foi possível confirmar a operação. Confira a conexão e tente novamente; seu rascunho permanece aberto.';
  if(/jwt|refresh.token|session.*expired/i.test(candidate))return 'Sua sessão expirou. Entre novamente para continuar.';
  if(/row.level|permission denied|42501/i.test(candidate))return 'Você não tem acesso a esta operação. Nenhuma permissão foi ampliada.';
  return candidate&&candidate.length<350&&!/https?:|bearer |eyJ[a-zA-Z0-9]/.test(candidate)?candidate:'Não foi possível concluir. Tente novamente e, se persistir, confira a configuração do projeto.';
}
