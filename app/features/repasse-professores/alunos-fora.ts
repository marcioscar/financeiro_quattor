/**
 * Quem ficou FORA do repasse do mês consultado, e por quê.
 *
 * A lista principal só aceita plano com status vigente ("active" ou
 * "suspended") que não venceu antes do mês começar. Tudo o mais some sem
 * deixar rastro — e é justamente isso que a gerência precisa ver na hora de
 * fechar o mês: quem cancelou, quem venceu e não renovou, quem tem plano que
 * ainda não começou.
 *
 * A janela olhada vai do início do mês ANTERIOR até o fim do consultado: um
 * aluno que venceu em agosto e não renovou é exatamente o "saiu em setembro".
 *
 * "concluido" que venceu dentro do mês ENTRA no repasse (ver
 * `entraNoRepasse`); fica aqui só o "concluido" encerrado antes do prazo.
 */

import { STATUS_PLANO_VIGENTE } from "./vigencia-plano";

/** Status que a importação da EVO grava em plano encerrado. Plano vendido aqui não vira "concluido". */
export const STATUS_CONCLUIDO = "concluido";

export interface JanelaMes {
  inicioMesAnterior: Date;
  inicioDoMes: Date;
  /** Início do mês seguinte — exclusivo. */
  fimDoMes: Date;
}

export interface PlanoCandidatoFora {
  alunoId: string;
  status: string;
  vencimento: Date | null;
  dataCancelamento?: Date | null;
  /** Trancado todos os dias do mês — repasse zero, ver trancamento-mes.ts. */
  trancadoMesInteiro?: boolean;
}

export type MotivoFora =
  | "trancado"
  | "cancelado"
  | "encerrado-antes"
  | "venceu-nao-renovou"
  | "em-fila"
  | "pagamento-pendente"
  | "outro";

export const LABEL_MOTIVO_FORA: Record<MotivoFora, string> = {
  trancado: "Trancado o mês todo",
  cancelado: "Cancelado",
  "encerrado-antes": "Encerrado antes do vencimento",
  "venceu-nao-renovou": "Venceu e não renovou",
  "em-fila": "Plano ainda não começou",
  "pagamento-pendente": "Pagamento pendente",
  outro: "Outro status",
};

/**
 * Mesmo critério do `where` de buscarClientesAtivosPorPlano, em memória:
 * status vigente que não venceu antes do mês, OU "concluido" que venceu
 * dentro dele — o aluno treinou até o vencimento, o professor tem direito.
 * Decisão de 28/09/2026: a importação da EVO gravou "concluido" em 5 alunos
 * de Pilates que venceram entre 11/09 e 26/09, e eles sumiam de setembro.
 */
export function entraNoRepasse(plano: PlanoCandidatoFora, janela: Pick<JanelaMes, "inicioDoMes" | "fimDoMes">): boolean {
  const { inicioDoMes, fimDoMes } = janela;
  if (plano.trancadoMesInteiro) return false;
  if (STATUS_PLANO_VIGENTE.includes(plano.status)) {
    return plano.vencimento == null || plano.vencimento >= inicioDoMes;
  }
  if (plano.status === STATUS_CONCLUIDO) {
    return plano.vencimento != null && plano.vencimento >= inicioDoMes && plano.vencimento < fimDoMes;
  }
  return false;
}

export function motivoFora(plano: PlanoCandidatoFora, inicioDoMes: Date): MotivoFora {
  const status = plano.status.toLowerCase();
  if (plano.trancadoMesInteiro) return "trancado";
  if (status === "canceled" || status === "cancelled") return "cancelado";
  if (status === "in queue") return "em-fila";
  // Antes do "concluido": plano que venceu no mês anterior sai daqui seja
  // qual for o status gravado ("active" ou "concluido" vindo da EVO).
  if (plano.vencimento && plano.vencimento < inicioDoMes) return "venceu-nao-renovou";
  // O que venceu dentro do mês já entrou (entraNoRepasse); sobra o que foi
  // encerrado com vencimento depois do mês — troca de plano, por exemplo.
  if (status === STATUS_CONCLUIDO) return "encerrado-antes";
  if (status === "past_due" || status === "unpaid" || status === "failed") return "pagamento-pendente";
  return "outro";
}

/**
 * Um plano por aluno — o de vencimento mais recente (sem vencimento conta
 * como o mais recente: é assinatura recorrente) — e só de quem NÃO está na
 * lista principal. Aluno que cancelou um plano e tem outro vigente da mesma
 * modalidade não ficou fora de nada.
 */
export function selecionarAlunosFora<T extends PlanoCandidatoFora>(
  planos: T[],
  alunoIdsNoRepasse: Set<string>,
  janela: JanelaMes,
): { plano: T; motivo: MotivoFora }[] {
  const { inicioMesAnterior, inicioDoMes } = janela;
  const porAluno = new Map<string, T>();
  for (const plano of planos) {
    if (entraNoRepasse(plano, janela)) continue;
    if (alunoIdsNoRepasse.has(plano.alunoId)) continue;
    // Cancelado há meses com vencimento lá na frente não "saiu" neste mês —
    // em 09/2026 eram 4 dos 14 do Pilates, cancelados entre março e junho.
    if (plano.dataCancelamento && plano.dataCancelamento < inicioMesAnterior) continue;

    const atual = porAluno.get(plano.alunoId);
    if (!atual || maisRecente(plano, atual)) porAluno.set(plano.alunoId, plano);
  }
  return [...porAluno.values()].map((plano) => ({ plano, motivo: motivoFora(plano, inicioDoMes) }));
}

function maisRecente(a: PlanoCandidatoFora, b: PlanoCandidatoFora): boolean {
  if (a.vencimento == null) return b.vencimento != null;
  if (b.vencimento == null) return false;
  return a.vencimento > b.vencimento;
}
