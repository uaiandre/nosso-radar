import {describe,it,expect} from 'vitest';
import {dateLabel,specialDateInYear,safeWebUrl,todaySP,errorMessage} from '../src/lib/domain';
import type {SpecialDate} from '../src/lib/types';
const date=(month:number,day:number,start_year:number|null=null)=>({month,day,start_year}) as SpecialDate;
describe('datas civis e especiais',()=>{
 it('não converte dia civil para UTC',()=>expect(dateLabel('2027-01-01')).toBe('01/01/2027'));
 it('formata ausência de data',()=>expect(dateLabel(null)).toBe('Sem data'));
 it('hoje SP é civil',()=>expect(todaySP()).toMatch(/^\d{4}-\d{2}-\d{2}$/));
 it('repete anualmente sem eventos',()=>{expect(specialDateInYear(date(5,6),2027)).toBe('2027-05-06');expect(specialDateInYear(date(5,6),2028)).toBe('2028-05-06');});
 it('29/02 em ano comum é28/02',()=>expect(specialDateInYear(date(2,29),2027)).toBe('2027-02-28'));
 it('29/02 em ano bissexto preserva dia',()=>expect(specialDateInYear(date(2,29),2028)).toBe('2028-02-29'));
 it('século não bissexto',()=>expect(specialDateInYear(date(2,29),2100)).toBe('2100-02-28'));
 it('não antecipa ano inicial',()=>expect(specialDateInYear(date(1,1,2028),2027)).toBeNull());
 it.each([[4,31],[0,1],[13,1],[2,30],[1,0]])('recusa data impossível %s/%s',(month,day)=>expect(specialDateInYear(date(month,day),2027)).toBeNull());
});
describe('links e mensagens',()=>{
 it.each(['javascript:alert(1)','data:text/html,test','file:///a','https://user:pass@example.com','/relativo'])('recusa link %s',v=>expect(safeWebUrl(v)).toBeNull());
 it('aceita links web',()=>expect(safeWebUrl('https://example.com/a')).toBe('https://example.com/a'));
 it('não exibe credenciais em erro',()=>expect(errorMessage(new Error('Bearer eyJabc.secret'))).not.toContain('eyJabc'));
});
