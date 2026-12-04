/**
 * Um contrato por aluno no repasse: o de contratação mais recente.
 *
 * Quem renova no meio do mês esteve vigente com os DOIS contratos naquele
 * mês, mas o professor recebe uma vez só, pelo contrato novo (decisão de
 * 28/09/2026). Antes cada contrato virava uma linha: em 09/2026 eram 30
 * alunos duplicados, uns R$ 3.370 de repasse a mais somando as modalidades.
 *
 * Aplicado DENTRO de uma modalidade: o aluno que faz Judô e Pilates continua
 * nas duas listas.
 */
export function contratoMaisRecentePorAluno<T extends { alunoId: string; dataContratacao: Date }>(
  planos: T[],
): T[] {
  const porAluno = new Map<string, T>();
  for (const plano of planos) {
    const atual = porAluno.get(plano.alunoId);
    if (!atual || plano.dataContratacao > atual.dataContratacao) porAluno.set(plano.alunoId, plano);
  }
  return [...porAluno.values()];
}
