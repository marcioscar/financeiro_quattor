/**
 * Dias trancados de um contrato dentro do mês do repasse.
 *
 * Trancamento reduz o repasse na proporção dos dias (decisão de 28/09/2026):
 * trancado 10 de 30 dias, o professor recebe 2/3 do repasse daquele mês.
 * Trancado o mês inteiro, o repasse é zero e o aluno vai pro quadro "Fora do
 * repasse". Antes disso, trancado contava cheio (decisão de 01/09/2026).
 *
 * Os dias do trancamento não se perdem: o trancamento empurra o vencimento,
 * e o aluno volta a contar cheio no mês que ganhou no fim do contrato.
 *
 * Datas gravadas à meia-noite de Brasília (03:00 UTC); as duas pontas da
 * janela contam — 31/08 a 07/09 são 8 dias, mesmo critério de
 * `diasEntreInclusivo` em situacao-plano.ts.
 */

const MS_DIA = 24 * 60 * 60 * 1000;
const OFFSET_BRASILIA_MS = 3 * 60 * 60 * 1000;

/** Dia de Brasília como número inteiro — pra contar dias sem fuso no meio. */
function diaBrasilia(data: Date): number {
  return Math.floor((data.getTime() - OFFSET_BRASILIA_MS) / MS_DIA);
}

export function diasNoMes(periodo: { mes: number; ano: number }): number {
  return new Date(Date.UTC(periodo.ano, periodo.mes, 0)).getUTCDate();
}

export interface JanelaTrancamento {
  inicio: Date | null;
  fim: Date | null;
}

/**
 * Dias do mês cobertos por pelo menos uma janela. Janelas sobrepostas não
 * contam o mesmo dia duas vezes; janela sem início é ignorada (não dá
 * pra saber quais dias ela cobre); sem fim (tempo indeterminado) cobre até o
 * fim do mês.
 */
export function diasTrancadosNoMes(janelas: JanelaTrancamento[], periodo: { mes: number; ano: number }): number {
  const primeiro = Math.floor(Date.UTC(periodo.ano, periodo.mes - 1, 1) / MS_DIA);
  const ultimo = primeiro + diasNoMes(periodo) - 1;

  const dias = new Set<number>();
  for (const janela of janelas) {
    if (!janela.inicio) continue;
    const de = Math.max(diaBrasilia(janela.inicio), primeiro);
    // Sem fim = trancamento por tempo indeterminado: vale até o fim do mês.
    const ate = janela.fim ? Math.min(diaBrasilia(janela.fim), ultimo) : ultimo;
    for (let d = de; d <= ate; d++) dias.add(d);
  }
  return dias.size;
}

export function trancadoMesInteiro(linha: { diasTrancados?: number | null; diasNoMes?: number | null }): boolean {
  return Boolean(linha.diasNoMes && linha.diasTrancados && linha.diasTrancados >= linha.diasNoMes);
}
