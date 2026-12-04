/**
 * Quanto o fechamento GRAVADO do mês se afastou da situação de hoje.
 *
 * O snapshot é gravado de propósito (ver `salvarRepasseMes`): o repasse do
 * mês tem que ficar fixo, senão uma troca de turma em outubro mudaria o que
 * já foi pago em setembro. O problema é o silêncio — a tela mostrava o
 * gravado sem dizer o quanto ele já estava velho. Medido em 16/09/2026: o
 * Judô de setembro estava gravado com 108 alunos / R$ 14.865,06 contra 133
 * alunos / R$ 19.350,06 ao vivo (+30%), e nada na tela dizia isso.
 *
 * Este módulo só COMPARA e avisa. Trocar o gravado pelo recalculado continua
 * sendo decisão de quem fecha o mês, no botão "Recalcular".
 */

import { calcularMensalidadeCentavos } from "./plano-preco-mensal";

/** A partir de quanto a diferença merece aviso na tela. */
export const LIMIAR_DIVERGENCIA = 0.1;

export interface ItemComparavel {
  valorCentavos: number;
  nomePlano: string;
}

export interface DivergenciaSnapshot {
  alunosGravados: number;
  alunosAoVivo: number;
  receitaGravadaCentavos: number;
  receitaAoVivoCentavos: number;
  /** Ao vivo − gravado. Positivo = o gravado está deixando gente de fora. */
  deltaCentavos: number;
  /** Fração sobre o gravado. 1 (100%) quando o gravado é zero e o ao vivo não. */
  deltaPercentual: number;
}

function receitaDe(itens: ItemComparavel[]): number {
  let total = 0;
  for (const item of itens) {
    total += calcularMensalidadeCentavos(item.valorCentavos, item.nomePlano) ?? 0;
  }
  return total;
}

/**
 * `null` quando não há o que avisar: sem snapshot gravado, ou diferença
 * abaixo do limiar. Quem chama só precisa testar se veio algo.
 */
export function compararSnapshot(
  gravados: ItemComparavel[],
  aoVivo: ItemComparavel[],
): DivergenciaSnapshot | null {
  const receitaGravadaCentavos = receitaDe(gravados);
  const receitaAoVivoCentavos = receitaDe(aoVivo);
  const deltaCentavos = receitaAoVivoCentavos - receitaGravadaCentavos;

  // Gravado zerado com algo ao vivo é 100% de diferença, não divisão por
  // zero — e é justamente o caso de um mês que ninguém fechou direito.
  const deltaPercentual =
    receitaGravadaCentavos > 0
      ? deltaCentavos / receitaGravadaCentavos
      : receitaAoVivoCentavos > 0
        ? 1
        : 0;

  if (Math.abs(deltaPercentual) < LIMIAR_DIVERGENCIA) return null;

  return {
    alunosGravados: gravados.length,
    alunosAoVivo: aoVivo.length,
    receitaGravadaCentavos,
    receitaAoVivoCentavos,
    deltaCentavos,
    deltaPercentual,
  };
}
