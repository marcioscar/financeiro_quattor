/**
 * Recorte de recepcao/apps/web/app/features/alunos/situacao-plano.ts — só o
 * que o repasse usa. Mantenha igual ao original.
 */

function inicioDoDia(data: Date): Date {
  const d = new Date(data);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Status de banco que contam como matrícula viva. "suspended" entra porque o
 * aluno trancado segue matriculado e conta no repasse do professor.
 */
export const STATUS_PLANO_VIGENTE = ["active", "suspended"];

/**
 * O `where` do Prisma de plano vigente no dia `dia`.
 * - `vencimento` ausente conta como sem vencimento (`isSet: false`).
 * - o corte é o INÍCIO do dia: vence hoje ainda vale hoje.
 * - `dataContratacao` futura (renovação emendada) fica de fora.
 */
export function whereVigenteEm(dia: Date = new Date()) {
  const inicio = inicioDoDia(dia);
  const fim = new Date(inicio);
  fim.setHours(23, 59, 59, 999);
  return {
    dataContratacao: { lte: fim },
    AND: [
      { OR: [{ status: { in: STATUS_PLANO_VIGENTE } }, { status: "in queue", dataInicio: { lte: fim } }] },
      { OR: [{ vencimento: null }, { vencimento: { isSet: false } }, { vencimento: { gte: inicio } }] },
    ],
  };
}
