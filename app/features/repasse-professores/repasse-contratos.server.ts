import { db } from "~/db.server";
import { calcularMensalidadeCentavos, calcularResumoRepasse, repasseDaLinhaCentavos } from "./plano-preco-mensal";
import { getFiltroPlanoPorId, type FiltroPlanoId } from "./plano-filtros";
import {
  buscarClientesAtivosPorPlano,
  filtrarClientesPorProfessor,
  professoresDaLinha,
  type ClienteRepasseRow,
} from "./buscar-clientes-plano.server";

export type RepasseMesGravado = {
  mes: number;
  ano: number;
  planoFiltro: FiltroPlanoId;
  professorFiltro: string;
  totalAlunos: number;
  totalRepasseCentavos: number;
  gravadoEm: Date;
  clientes: ClienteRepasseRow[];
  /** Todos os clientes gravados no mês/ano/plano, sem filtro de professor — usado pra montar a lista de professores do filtro. */
  clientesCompletos: ClienteRepasseRow[];
  /**
   * `true` quando os clientes vieram da SOMA de registros por professor, e
   * não de um registro "todos" gravado de propósito. Nesse caso a lista pode
   * estar incompleta (só cobre quem já foi fechado), e o chamador deve
   * completar com os alunos ativos. Ver buscarRegistroCombinadoPorProfessores.
   */
  combinadoParcial: boolean;
};

function clienteParaItem(cliente: ClienteRepasseRow) {
  return {
    alunoId: cliente.alunoId,
    nomeAluno: cliente.nomeCliente,
    nomePlano: cliente.nomePlano,
    valorCentavos: cliente.valorCentavos,
    mensalidadeCentavos: calcularMensalidadeCentavos(cliente.valorCentavos, cliente.nomePlano),
    repasseCentavos: repasseDaLinhaCentavos(cliente),
    diasTrancados: cliente.diasTrancados ?? null,
    diasNoMes: cliente.diasNoMes ?? null,
    dataInicio: cliente.dataInicio ? new Date(cliente.dataInicio) : null,
    dataFim: cliente.dataFim ? new Date(cliente.dataFim) : null,
    nomeProfessor: cliente.nomeProfessor,
  };
}

function itemParaCliente(item: {
  alunoId: string | null;
  nomeAluno: string;
  nomePlano: string;
  valorCentavos: number;
  dataInicio: Date | null;
  dataFim: Date | null;
  nomeProfessor: string | null;
  diasTrancados?: number | null;
  diasNoMes?: number | null;
}, index: number): ClienteRepasseRow {
  return {
    id: `gravado-${index}`,
    alunoId: item.alunoId,
    nomeCliente: item.nomeAluno,
    nomePlano: item.nomePlano,
    valorCentavos: item.valorCentavos,
    dataInicio: item.dataInicio ? item.dataInicio.toISOString().slice(0, 10) : null,
    dataFim: item.dataFim ? item.dataFim.toISOString().slice(0, 10) : null,
    nomeProfessor: item.nomeProfessor,
    diasTrancados: item.diasTrancados ?? null,
    diasNoMes: item.diasNoMes ?? null,
  };
}

function ordenarPorNome(clientes: ClienteRepasseRow[]): ClienteRepasseRow[] {
  return [...clientes].sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR"));
}

async function buscarRegistroExato(
  mes: number,
  ano: number,
  planoFiltro: FiltroPlanoId,
  professorFiltro: string,
): Promise<RepasseMesGravado | null> {
  const registro = await db.repasseProfessorMes.findUnique({
    where: {
      repasse_mes_plano_professor: { mes, ano, planoFiltro, professorFiltro },
    },
  });
  if (!registro || registro.itens.length === 0) return null;

  const clientes = ordenarPorNome(registro.itens.map((item, i) => itemParaCliente(item, i)));

  return {
    mes: registro.mes,
    ano: registro.ano,
    planoFiltro,
    professorFiltro,
    totalAlunos: registro.totalAlunos,
    totalRepasseCentavos: registro.totalRepasseCentavos,
    gravadoEm: registro.gravadoEm,
    clientes,
    clientesCompletos: clientes,
    combinadoParcial: false,
  };
}

/**
 * Junta todos os registros gravados (um por professor) de um mês/ano/plano
 * quando não existe um registro consolidado "todos" — cada registro salvo
 * com um professor específico contém um subconjunto de alunos, então basta
 * concatenar os itens (mesma lógica do financeiro_quattor).
 *
 * ATENÇÃO ao que essa concatenação NÃO garante: ela só cobre os professores
 * que alguém chegou a gravar. Se o mês foi fechado pra um professor só, o
 * resultado é um "todos" que esconde todo o resto — em 01/09/2026 o Pilates
 * de setembro tinha um único registro (ANA LIDIA, 10 alunos) e a tela
 * mostrava 10 alunos e R$ 1.565,51 no lugar dos 55 alunos reais, sem nenhum
 * aviso. Por isso o chamador precisa completar o combinado com os alunos
 * ativos que não estão em registro nenhum — ver `completarComAtivos` e o
 * loader de gerencial.repasse-professores.
 */
async function buscarRegistroCombinadoPorProfessores(
  mes: number,
  ano: number,
  planoFiltro: FiltroPlanoId,
): Promise<RepasseMesGravado | null> {
  const registros = await db.repasseProfessorMes.findMany({ where: { mes, ano, planoFiltro } });
  if (registros.length === 0) return null;

  const clientes = ordenarPorNome(
    registros.flatMap((registro) => registro.itens.map((item, i) => itemParaCliente(item, i))),
  );
  if (clientes.length === 0) return null;

  const resumo = calcularResumoRepasse(clientes);
  const gravadoEm = registros.reduce(
    (maisRecente, registro) => (registro.gravadoEm > maisRecente ? registro.gravadoEm : maisRecente),
    registros[0].gravadoEm,
  );

  return {
    mes,
    ano,
    planoFiltro,
    professorFiltro: "todos",
    totalAlunos: resumo.totalAlunos,
    totalRepasseCentavos: resumo.totalRepasseCentavos,
    gravadoEm,
    clientes,
    clientesCompletos: clientes,
    combinadoParcial: true,
  };
}

/**
 * Busca o snapshot gravado. Se não houver registro exato pro professor
 * filtrado, reaproveita os demais registros salvos do mesmo mês/ano/plano
 * (consolidado "todos" ou a soma dos registros por professor) em vez de
 * recalcular do zero.
 */
export async function buscarRepasseMes(
  mes: number,
  ano: number,
  planoFiltro: FiltroPlanoId,
  professorFiltro: string,
): Promise<RepasseMesGravado | null> {
  const registro = await buscarRegistroExato(mes, ano, planoFiltro, professorFiltro);
  if (registro) return registro;

  if (professorFiltro === "todos") {
    return buscarRegistroCombinadoPorProfessores(mes, ano, planoFiltro);
  }

  const registroTodos =
    (await buscarRegistroExato(mes, ano, planoFiltro, "todos")) ??
    (await buscarRegistroCombinadoPorProfessores(mes, ano, planoFiltro));
  if (!registroTodos) return null;

  const clientesFiltrados = registroTodos.clientes.filter((c) =>
    professoresDaLinha(c.nomeProfessor).includes(professorFiltro),
  );
  if (clientesFiltrados.length === 0) return null;

  const resumo = calcularResumoRepasse(clientesFiltrados);

  return {
    ...registroTodos,
    professorFiltro,
    clientes: clientesFiltrados,
    totalAlunos: resumo.totalAlunos,
    totalRepasseCentavos: resumo.totalRepasseCentavos,
  };
}

/**
 * Devolve os clientes ativos que NÃO estão no snapshot gravado, casando por
 * `alunoId`. É o que impede um mês fechado pela metade de esconder alunos:
 * quem já foi gravado mantém as edições feitas à mão, e quem nunca entrou em
 * registro nenhum entra com o valor calculado na hora.
 *
 * Casa por `alunoId` e não por nome porque a tela deixa editar o nome da
 * linha; dois alunos homônimos também quebrariam o casamento por nome. Linha
 * gravada sem `alunoId` (adicionada à mão pelo botão "Adicionar aluno") não
 * casa com ninguém e por isso nunca suprime um aluno ativo.
 */
export function clientesAtivosForaDoSnapshot(
  snapshot: ClienteRepasseRow[],
  ativos: ClienteRepasseRow[],
): ClienteRepasseRow[] {
  const idsGravados = new Set(snapshot.map((c) => c.alunoId).filter((id): id is string => Boolean(id)));
  return ativos.filter((c) => !c.alunoId || !idsGravados.has(c.alunoId));
}

export function professoresDosClientes(clientes: ClienteRepasseRow[]): string[] {
  return [...new Set(clientes.flatMap((c) => professoresDaLinha(c.nomeProfessor)))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
}

export async function salvarRepasseMes(input: {
  mes: number;
  ano: number;
  planoFiltro: FiltroPlanoId;
  professorFiltro: string;
  clientes: ClienteRepasseRow[];
}): Promise<{ totalAlunos: number; totalRepasseCentavos: number }> {
  const filtro = getFiltroPlanoPorId(input.planoFiltro);
  if (!filtro) {
    throw new Error("Tipo de plano inválido.");
  }
  if (input.clientes.length === 0) {
    throw new Error("Não há alunos para gravar com os filtros atuais.");
  }

  // A conferência por aula dada (D3) é calculada só no recepcao. Ao regravar
  // aqui, mantém a que ele já gravou por aluno em vez de apagá-la.
  const existente = await db.repasseProfessorMes.findUnique({
    where: {
      repasse_mes_plano_professor: {
        mes: input.mes,
        ano: input.ano,
        planoFiltro: input.planoFiltro,
        professorFiltro: input.professorFiltro,
      },
    },
    select: { itens: true },
  });
  const conferidaPorAluno = new Map(
    (existente?.itens ?? []).filter((i) => i.alunoId).map((i) => [i.alunoId as string, i]),
  );
  const itens = input.clientes.map((cliente) => {
    const conferida = cliente.alunoId ? conferidaPorAluno.get(cliente.alunoId) : undefined;
    return {
      ...clienteParaItem(cliente),
      aulasPrevistas: conferida?.aulasPrevistas ?? null,
      aulasRealizadas: conferida?.aulasRealizadas ?? null,
      repassePorAulaCentavos: conferida?.repassePorAulaCentavos ?? null,
    };
  });
  const resumo = calcularResumoRepasse(input.clientes);

  const dados = {
    mes: input.mes,
    ano: input.ano,
    planoFiltro: input.planoFiltro,
    professorFiltro: input.professorFiltro,
    totalAlunos: resumo.totalAlunos,
    totalRepasseCentavos: resumo.totalRepasseCentavos,
    gravadoEm: new Date(),
    itens,
  };

  await db.repasseProfessorMes.upsert({
    where: {
      repasse_mes_plano_professor: {
        mes: input.mes,
        ano: input.ano,
        planoFiltro: input.planoFiltro,
        professorFiltro: input.professorFiltro,
      },
    },
    create: dados,
    update: dados,
  });

  return { totalAlunos: resumo.totalAlunos, totalRepasseCentavos: resumo.totalRepasseCentavos };
}

export interface RepasseCarregado {
  clientes: ClienteRepasseRow[];
  professoresDisponiveis: string[];
  fonte: "banco" | "live";
  gravadoEm: Date | null;
  /**
   * Os alunos ativos AGORA, com os mesmos filtros. Sai de graça: a busca ao
   * vivo já acontece em toda chamada (é dela que vem a lista de professores),
   * e antes era jogada fora quando havia snapshot. Serve pra tela comparar o
   * gravado com a situação de hoje — ver `compararSnapshot`.
   */
  clientesAoVivo: ClienteRepasseRow[];
}

/**
 * Monta a lista de alunos e a lista de professores do filtro — a fonte única
 * da tela e do PDF, que antes resolviam isso cada um do seu jeito e por isso
 * divergiam.
 *
 * Duas correções moram aqui, as duas do mesmo caso: mês fechado pela metade.
 *
 * 1. Os professores do filtro saem SEMPRE da situação ao vivo (mais os do
 *    snapshot, pra não sumir quem já não tem aluno ativo). Montar a lista só
 *    com o que foi gravado escondia todo professor que ainda não teve o mês
 *    fechado.
 * 2. Um "todos" que é só a soma dos professores já gravados é completado com
 *    os alunos ativos que não estão em registro nenhum. Sem isso, um único
 *    professor fechado fazia a tela mostrar o repasse dele como se fosse o
 *    da modalidade inteira.
 *
 * Medido em 01/09/2026: Pilates de setembro tinha um só registro (ANA LIDIA,
 * 10 alunos) e a tela mostrava 10 alunos / R$ 1.565,51 no lugar dos 55
 * alunos reais, com só uma professora no filtro.
 */
export async function carregarRepasse(
  planoFiltro: FiltroPlanoId,
  professorFiltro: string,
  periodo: { mes: number; ano: number },
  opcoes: { forcarRecalculo?: boolean } = {},
): Promise<RepasseCarregado> {
  const { clientes: todosClientes, professoresDisponiveis: professoresAtivos } =
    await buscarClientesAtivosPorPlano(planoFiltro, periodo);

  if (!opcoes.forcarRecalculo) {
    const salvo = await buscarRepasseMes(periodo.mes, periodo.ano, planoFiltro, professorFiltro);
    if (salvo) {
      const professoresDisponiveis = [
        ...new Set([...professoresAtivos, ...professoresDosClientes(salvo.clientesCompletos)]),
      ].sort((a, b) => a.localeCompare(b, "pt-BR"));

      const clientes =
        salvo.combinadoParcial && professorFiltro === "todos"
          ? ordenarPorNome([
              ...salvo.clientes,
              ...clientesAtivosForaDoSnapshot(salvo.clientesCompletos, todosClientes),
            ])
          : salvo.clientes;

      return {
        clientes,
        professoresDisponiveis,
        fonte: "banco",
        gravadoEm: salvo.gravadoEm,
        clientesAoVivo: filtrarClientesPorProfessor(todosClientes, professorFiltro),
      };
    }
  }

  const aoVivo = filtrarClientesPorProfessor(todosClientes, professorFiltro);

  return {
    clientes: aoVivo,
    professoresDisponiveis: professoresAtivos,
    fonte: "live",
    gravadoEm: null,
    clientesAoVivo: aoVivo,
  };
}
