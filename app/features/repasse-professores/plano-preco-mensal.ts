/**
 * Extrai a duração (em meses) do texto do nome do plano — mesma heurística
 * do financeiro_quattor (app/lib/plano-preco-mensal.ts), portada pra
 * centavos. `PlanoContratado` não guarda a duração como campo estruturado
 * (é só um snapshot do valor/nome no momento da venda), então recalculamos
 * a partir do texto — validado contra os planos ativos reais: só 3 de 289
 * (as "ASSINATURA" antigas importadas da EVO) não têm duração detectável,
 * mesmo comportamento do financeiro (viram "sem mensalidade calculável").
 */
const DURACAO_POR_PALAVRA: [RegExp, number][] = [
  [/\bANUAL\b/, 12],
  [/\bSEMESTRAL\b/, 6],
  [/\bTRIMESTRAL\b/, 3],
  [/\bBIMESTRAL\b/, 2],
  [/\bMENSAL\b/, 1],
  // ASSINATURA é cobrança recorrente: o valor do plano JÁ É o do mês, então
  // a duração pra dividir é 1 (não é "sem duração"). Sem isto, esses planos
  // caíam em "sem mensalidade calculável" e o professor não recebia NADA por
  // esses alunos — três no judô, R$ 202,00/mês deixando de ser pagos.
  //
  // Fica por ÚLTIMO de propósito: se o nome trouxer uma duração explícita
  // ("ASSINATURA ANUAL"), ela ganha.
  [/\bASSINATURA\b/, 1],
];

export function extrairDuracaoMesesDoPlano(nomePlano: string): number | null {
  const nome = nomePlano.trim().toUpperCase();

  const matchMeses = nome.match(/(\d+)\s*MESES?\b/);
  if (matchMeses) {
    const meses = Number.parseInt(matchMeses[1], 10);
    if (meses > 0) return meses;
  }

  for (const [padrao, meses] of DURACAO_POR_PALAVRA) {
    if (padrao.test(nome)) return meses;
  }

  return null;
}

export const PERCENTUAL_REPASSE_PROFESSOR = 0.5;

export function calcularMensalidadeCentavos(valorCentavos: number, nomePlano: string): number | null {
  const meses = extrairDuracaoMesesDoPlano(nomePlano);
  // `< 0` e não `<= 0`: plano de cortesia (valor zero) tem mensalidade zero e
  // repasse zero — é diferente de "não deu pra calcular", e aparece na lista
  // com R$ 0,00 em vez de sumir do relatório.
  if (!meses || valorCentavos < 0) return null;
  return Math.round(valorCentavos / meses);
}

export function calcularRepasseCentavos(valorCentavos: number, nomePlano: string): number | null {
  const mensal = calcularMensalidadeCentavos(valorCentavos, nomePlano);
  if (mensal == null) return null;
  return Math.round(mensal * PERCENTUAL_REPASSE_PROFESSOR);
}

/** Dias trancados da linha no mês — ver trancamento-mes.ts. Ausente = nenhum. */
export type TrancamentoDaLinha = {
  diasTrancados?: number | null;
  diasNoMes?: number | null;
};

/**
 * Repasse do mês de UMA linha: o repasse cheio reduzido na proporção dos dias
 * trancados (trancado 10 de 30 dias → 2/3). É este, e não
 * `calcularRepasseCentavos`, que soma no total, no PDF e no fechamento.
 */
export function repasseDaLinhaCentavos(
  item: { valorCentavos: number; nomePlano: string } & TrancamentoDaLinha,
): number | null {
  const cheio = calcularRepasseCentavos(item.valorCentavos, item.nomePlano);
  if (cheio == null) return null;
  const { diasTrancados, diasNoMes } = item;
  if (!diasTrancados || !diasNoMes) return cheio;
  const diasPagos = Math.max(0, diasNoMes - diasTrancados);
  return Math.round((cheio * diasPagos) / diasNoMes);
}

export type ResumoRepasseProfessor = {
  totalAlunos: number;
  totalRepasseCentavos: number;
  alunosSemMensalidade: number;
};

export function calcularResumoRepasse(
  itens: ({ valorCentavos: number; nomePlano: string } & TrancamentoDaLinha)[],
): ResumoRepasseProfessor {
  let totalRepasseCentavos = 0;
  let alunosSemMensalidade = 0;

  for (const item of itens) {
    const repasse = repasseDaLinhaCentavos(item);
    if (repasse == null) {
      alunosSemMensalidade += 1;
      continue;
    }
    totalRepasseCentavos += repasse;
  }

  return {
    totalAlunos: itens.length,
    totalRepasseCentavos,
    alunosSemMensalidade,
  };
}

export function formatarCentavos(valorCentavos: number): string {
  return (valorCentavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}
