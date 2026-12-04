import type { ClienteRepasseRow } from "./buscar-clientes-plano.server";

export function criarLinhaManual(nomePlanoPadrao = ""): ClienteRepasseRow {
  const sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: `manual-${sufixo}`,
    alunoId: null,
    nomeCliente: "",
    nomePlano: nomePlanoPadrao,
    valorCentavos: 0,
    dataInicio: null,
    dataFim: null,
    nomeProfessor: null,
  };
}

type ClienteGravacaoRaw = {
  id?: string;
  alunoId?: string | null;
  nomeCliente?: string;
  nomePlano?: string;
  valorCentavos?: number;
  dataInicio?: string | null;
  dataFim?: string | null;
  nomeProfessor?: string | null;
  diasTrancados?: number | null;
  diasNoMes?: number | null;
};

/** Inteiro >= 0 ou null — os dias vêm do navegador e não podem virar NaN no banco. */
function diasOuNull(valor: unknown): number | null {
  const n = Number(valor);
  return valor != null && Number.isInteger(n) && n >= 0 ? n : null;
}

export function parseClientesGravacao(
  json: string,
): { clientes: ClienteRepasseRow[] } | { error: string } {
  try {
    const parsed = JSON.parse(json) as ClienteGravacaoRaw[];
    if (!Array.isArray(parsed)) {
      return { error: "Formato de dados inválido." };
    }

    const clientes: ClienteRepasseRow[] = [];

    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      const nomeCliente = item.nomeCliente?.trim() ?? "";
      const nomePlano = item.nomePlano?.trim() ?? "";
      const valorCentavos = Math.round(Number(item.valorCentavos));

      if (!nomeCliente) {
        return { error: `Linha ${i + 1}: informe o nome do cliente.` };
      }
      if (!nomePlano) {
        return { error: `Linha ${i + 1}: informe o nome do plano.` };
      }
      if (!Number.isFinite(valorCentavos) || valorCentavos < 0) {
        return { error: `Linha ${i + 1}: valor inválido.` };
      }

      clientes.push({
        id: item.id ?? `linha-${i}`,
        alunoId: item.alunoId ?? null,
        nomeCliente,
        nomePlano,
        valorCentavos,
        dataInicio: item.dataInicio ?? null,
        dataFim: item.dataFim ?? null,
        nomeProfessor: item.nomeProfessor?.trim() || null,
        diasTrancados: diasOuNull(item.diasTrancados),
        diasNoMes: diasOuNull(item.diasNoMes),
      });
    }

    return { clientes };
  } catch {
    return { error: "Não foi possível ler os dados editados." };
  }
}
