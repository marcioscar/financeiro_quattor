import { db } from "~/db.server";
import { whereVigenteEm } from "./vigencia-plano";
import { type FiltroPlanoId, getFiltroPlanoPorId } from "./plano-filtros";
import { contratoMaisRecentePorAluno } from "./contrato-por-aluno";
import { diasNoMes, diasTrancadosNoMes, trancadoMesInteiro } from "./trancamento-mes";
import { STATUS_CONCLUIDO, selecionarAlunosFora, type MotivoFora } from "./alunos-fora";

export interface ClienteRepasseRow {
  id: string;
  alunoId: string | null;
  nomeCliente: string;
  nomePlano: string;
  valorCentavos: number;
  dataInicio: string | null;
  dataFim: string | null;
  nomeProfessor: string | null;
  /** Dias trancados no mês consultado — o repasse cai na proporção. Ver trancamento-mes.ts. */
  diasTrancados?: number | null;
  diasNoMes?: number | null;
  /**
   * Turmas do plano — só as linhas ao vivo trazem. Serve à conferência por
   * aula dada (D3); não é gravado nem sai no PDF.
   */
  turmaIds?: string[];
  /**
   * `true` quando o professor de alguma turma da linha só foi achado pelo
   * nome (`Turma.professor`), porque a turma não tem `professorId`. Enquanto
   * houver linha assim, a base do repasse não pode trocar — ver
   * repasse-por-aula.ts.
   */
  usaFallbackNome?: boolean;
}

function paraDataISO(data: Date | null | undefined): string | null {
  return data ? data.toISOString().slice(0, 10) : null;
}

/**
 * Valor REALMENTE vendido do plano, quando apurado da venda na EVO.
 *
 * `valorCentavos` dos planos importados é o preço de TABELA: a EVO registra o
 * desconto como linha separada da venda. Medido em 2026-08-03: 668 dos 912
 * planos ativos têm desconto — o repasse saía inflado em 73% dos casos (ex.:
 * BOXE 2X TRIMESTRAL de tabela R$ 609,00 vendido por R$ 300,00).
 *
 * `valorVendaCentavos` vem de `saleItens[].saleValue` do item do plano, então
 * já exclui os outros itens da mesma venda — principalmente a TAXA DE
 * MATRÍCULA, que não é do professor. Somar os recebíveis da venda NÃO serve
 * como substituto justamente por misturar essa taxa.
 *
 * Preenchido por scripts/sincronizar-valor-venda-planos.ts; sem ele, cai no
 * valor do plano (comportamento antigo).
 */
function valorParaRepasse(plano: { valorVendaCentavos: number | null; valorCentavos: number }): number {
  // `!= null` e não `> 0`: venda de valor ZERO (cortesia/bolsa) é um valor
  // apurado, não ausência de dado — cair no `valorCentavos` aqui faria o
  // repasse sobre um preço que ninguém pagou.
  return plano.valorVendaCentavos != null ? plano.valorVendaCentavos : plano.valorCentavos;
}

/** Nomes de professor de uma linha, separados por " / " — ver schema.prisma (ItemRepasseProfessor). */
export function professoresDaLinha(nomeProfessor: string | null): string[] {
  if (!nomeProfessor) return [];
  return nomeProfessor
    .split("/")
    .map((n) => n.trim())
    .filter(Boolean);
}

type PlanoParaLinha = {
  id: string;
  alunoId: string;
  nomePlano: string;
  valorCentavos: number;
  valorVendaCentavos: number | null;
  dataContratacao: Date;
  vencimento: Date | null;
  turmaIds: string[];
};

/**
 * Resolve nome do aluno e professor(es) de cada plano — o professor vem de
 * `PlanoContratado.turmaIds -> Turma.professor`. Plano órfão (aluno apagado)
 * fica de fora.
 */
async function montarLinhas(planos: PlanoParaLinha[]): Promise<ClienteRepasseRow[]> {
  // Sem `include`/`select` relacional em `aluno`: alguns PlanoContratado são
  // órfãos (alunoId aponta pra um Aluno já apagado) — o Prisma quebra a
  // consulta inteira ("Field aluno is required... got null") se a relação
  // obrigatória não resolver. Busca à parte e ignora os órfãos.
  const alunoIdsUnicos = [...new Set(planos.map((p) => p.alunoId))];
  const alunos = alunoIdsUnicos.length
    ? await db.aluno.findMany({
        where: { id: { in: alunoIdsUnicos } },
        select: { id: true, nome: true, sobrenome: true },
      })
    : [];
  const alunoPorId = new Map(alunos.map((a) => [a.id, a]));

  const turmaIdsUnicos = [...new Set(planos.flatMap((p) => p.turmaIds))];
  const turmas = turmaIdsUnicos.length
    ? await db.turma.findMany({
        where: { id: { in: turmaIdsUnicos } },
        select: { id: true, professor: true },
      })
    : [];
  const professorPorTurma = new Map(turmas.map((t) => [t.id, t.professor?.trim() || null]));

  const clientes: ClienteRepasseRow[] = [];
  for (const p of planos) {
    const aluno = alunoPorId.get(p.alunoId);
    if (!aluno) continue;

    const professoresDoPlano = new Set<string>();
    for (const turmaId of p.turmaIds) {
      const professor = professorPorTurma.get(turmaId);
      if (professor) professoresDoPlano.add(professor);
    }

    clientes.push({
      id: p.id,
      alunoId: p.alunoId,
      nomeCliente: [aluno.nome, aluno.sobrenome].filter(Boolean).join(" "),
      nomePlano: p.nomePlano,
      valorCentavos: valorParaRepasse(p),
      dataInicio: paraDataISO(p.dataContratacao),
      dataFim: paraDataISO(p.vencimento),
      nomeProfessor: professoresDoPlano.size ? [...professoresDoPlano].sort().join(" / ") : null,
    });
  }
  return clientes;
}

/**
 * Dias trancados no mês de cada plano, somando trancamento lançado aqui e o
 * importado da EVO (os dois viram `AjusteContrato` tipo "trancamento").
 * Plano sem trancamento no mês não entra no mapa.
 */
async function diasTrancadosPorPlano(
  planoIds: string[],
  periodo: { mes: number; ano: number },
): Promise<Map<string, number>> {
  if (planoIds.length === 0) return new Map();
  const inicio = new Date(Date.UTC(periodo.ano, periodo.mes - 1, 1, 3, 0, 0));
  const fim = new Date(Date.UTC(periodo.ano, periodo.mes, 1, 3, 0, 0));

  const ajustes = await db.ajusteContrato.findMany({
    where: {
      planoContratadoId: { in: planoIds },
      tipo: "trancamento",
      // `not: true` e não `false`: lançamento antigo pode não ter o campo.
      cancelado: { not: true },
      inicio: { lt: fim },
      fim: { gte: inicio },
    },
    select: { planoContratadoId: true, inicio: true, fim: true },
  });

  const janelasPorPlano = new Map<string, { inicio: Date | null; fim: Date | null }[]>();
  for (const a of ajustes) {
    janelasPorPlano.set(a.planoContratadoId, [...(janelasPorPlano.get(a.planoContratadoId) ?? []), a]);
  }

  const dias = new Map<string, number>();
  for (const [planoId, janelas] of janelasPorPlano) {
    const n = diasTrancadosNoMes(janelas, periodo);
    if (n > 0) dias.set(planoId, n);
  }
  return dias;
}

/**
 * Busca os alunos com `PlanoContratado` ATIVO cujo nome bate com a
 * modalidade filtrada, já com o professor resolvido via
 * `Aluno -> PlanoContratado.turmaIds -> Turma.professor` (não a conexão
 * aluno-instrutor da EVO) — ver [[relatorio-repasse-professores]]. Quando o
 * plano tem turmas com professores diferentes (ex.: Judô 2x/semana),
 * `nomeProfessor` junta os nomes distintos com " / " (sem dividir o
 * repasse entre eles).
 */
export async function buscarClientesAtivosPorPlano(
  filtroId: FiltroPlanoId,
  periodo?: { mes: number; ano: number },
): Promise<{ clientes: ClienteRepasseRow[]; professoresDisponiveis: string[] }> {
  const filtro = getFiltroPlanoPorId(filtroId);
  if (!filtro) {
    return { clientes: [], professoresDisponiveis: [] };
  }

  // O status sozinho não basta: a vigência sai das datas (ver
  // situacao-plano.ts). É o `whereVigenteEm` com uma diferença: aqui vale
  // quem esteve vigente em QUALQUER dia do mês, não num dia só. Quem
  // renovou no meio do mês tem os dois contratos vigentes, mas entra uma vez
  // só, pelo contrato novo — ver contrato-por-aluno.ts.
  //
  // STATUS_PLANO_VIGENTE inclui "suspended": aluno trancado continua
  // contando pro professor, porque pagou o plano e só está parado por um
  // período (decisão da casa em 01/09/2026).
  // Vigência é apurada contra o MÊS CONSULTADO, não contra a data de hoje.
  // Com "hoje", um plano que venceu dia 03/08 sumia do repasse de agosto se a
  // consulta fosse feita no dia 04 — mas o aluno treinou no mês e o professor
  // tem direito. Medido em 2026-08-04: 27 planos venceram entre 01/08 e
  // aquele dia e estavam fora da lista.
  //
  // O corte de baixo (`dataContratacao <= fim do mês`) evita o oposto:
  // consultar um mês passado e trazer plano vendido depois dele.
  const referencia = periodo
    ? {
        inicio: new Date(Date.UTC(periodo.ano, periodo.mes - 1, 1, 3, 0, 0)),
        fim: new Date(Date.UTC(periodo.ano, periodo.mes, 1, 3, 0, 0)),
      }
    : null;

  // Plano "concluido" que venceu DENTRO do mês também entra: o aluno treinou
  // até o vencimento e o professor tem direito, mesma regra do "active"
  // vencido acima. Existe porque a última importação da EVO (28/09/2026)
  // gravou "concluido" nos planos que ela já tinha encerrado, e 5 alunos de
  // Pilates que venceram entre 11/09 e 26/09 sumiam do repasse de setembro.
  // Só até o fim do mês: "concluido" com vencimento depois dele foi
  // encerrado antes do prazo e não conta. Ver alunos-fora.ts (entraNoRepasse).
  const planosAtivos = await db.planoContratado.findMany({
    where: referencia
      ? {
          OR: [
            { ...whereVigenteEm(referencia.inicio), dataContratacao: { lt: referencia.fim } },
            {
              status: STATUS_CONCLUIDO,
              vencimento: { gte: referencia.inicio, lt: referencia.fim },
              dataContratacao: { lt: referencia.fim },
            },
          ],
        }
      : whereVigenteEm(new Date()),
    select: {
      id: true,
      alunoId: true,
      nomePlano: true,
      valorCentavos: true,
      dataContratacao: true,
      vencimento: true,
      turmaIds: true,
      valorVendaCentavos: true,
    },
  });

  const planosDoFiltro = contratoMaisRecentePorAluno(
    planosAtivos.filter((p) => filtro.corresponde(p.nomePlano)),
  );
  let clientes = await montarLinhas(planosDoFiltro);

  // Trancamento reduz o repasse na proporção dos dias; trancado o mês
  // inteiro sai da lista e aparece no quadro "Fora do repasse" — ver
  // trancamento-mes.ts.
  if (periodo) {
    const dias = await diasTrancadosPorPlano(
      planosDoFiltro.map((p) => p.id),
      periodo,
    );
    const totalDias = diasNoMes(periodo);
    clientes = clientes
      .map((c) => (dias.has(c.id) ? { ...c, diasTrancados: dias.get(c.id)!, diasNoMes: totalDias } : c))
      .filter((c) => !trancadoMesInteiro(c));
  }

  clientes.sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR"));

  const professoresDisponiveis = [
    ...new Set(clientes.flatMap((c) => professoresDaLinha(c.nomeProfessor))),
  ].sort((a, b) => a.localeCompare(b, "pt-BR"));

  return { clientes, professoresDisponiveis };
}

export function filtrarClientesPorProfessor<T extends ClienteRepasseRow>(
  clientes: T[],
  professorFiltro: string,
): T[] {
  if (professorFiltro === "todos") return clientes;
  return clientes.filter((c) => professoresDaLinha(c.nomeProfessor).includes(professorFiltro));
}

export interface ClienteForaRow extends ClienteRepasseRow {
  motivo: MotivoFora;
  statusPlano: string;
  /** "YYYY-MM-DD" — só nos cancelados. */
  dataCancelamento: string | null;
}

/**
 * Alunos da modalidade que tiveram plano no mês consultado ou no anterior e
 * NÃO estão na lista do repasse — cancelados, vencidos sem renovação, plano
 * na fila. Ver alunos-fora.ts.
 *
 * `alunoIdsNoRepasse` é a lista que a TELA mostra (gravada ou ao vivo), não
 * a ao vivo: quem foi incluído à mão num fechamento gravado não está "fora".
 */
export async function buscarClientesForaDoMes(
  filtroId: FiltroPlanoId,
  periodo: { mes: number; ano: number },
  alunoIdsNoRepasse: Set<string>,
): Promise<ClienteForaRow[]> {
  const filtro = getFiltroPlanoPorId(filtroId);
  if (!filtro) return [];

  const inicioMesAnterior = new Date(Date.UTC(periodo.ano, periodo.mes - 2, 1, 3, 0, 0));
  const inicioDoMes = new Date(Date.UTC(periodo.ano, periodo.mes - 1, 1, 3, 0, 0));
  const fimDoMes = new Date(Date.UTC(periodo.ano, periodo.mes, 1, 3, 0, 0));

  const planos = await db.planoContratado.findMany({
    where: {
      OR: [{ vencimento: null }, { vencimento: { isSet: false } }, { vencimento: { gte: inicioMesAnterior } }],
      dataContratacao: { lt: fimDoMes },
    },
    select: {
      id: true,
      alunoId: true,
      nomePlano: true,
      valorCentavos: true,
      dataContratacao: true,
      vencimento: true,
      turmaIds: true,
      valorVendaCentavos: true,
      status: true,
      dataCancelamento: true,
    },
  });

  const planosDoFiltro = planos.filter((p) => filtro.corresponde(p.nomePlano));
  const totalDias = diasNoMes(periodo);
  const dias = await diasTrancadosPorPlano(
    planosDoFiltro.map((p) => p.id),
    periodo,
  );

  const fora = selecionarAlunosFora(
    planosDoFiltro.map((p) => ({ ...p, trancadoMesInteiro: (dias.get(p.id) ?? 0) >= totalDias })),
    alunoIdsNoRepasse,
    { inicioMesAnterior, inicioDoMes, fimDoMes },
  );
  const motivoPorPlano = new Map(fora.map((f) => [f.plano.id, f]));

  const linhas = await montarLinhas(fora.map((f) => f.plano));
  return linhas
    .map((linha) => {
      const { plano, motivo } = motivoPorPlano.get(linha.id)!;
      return {
        ...linha,
        motivo,
        statusPlano: plano.status,
        dataCancelamento: paraDataISO(plano.dataCancelamento),
        ...(motivo === "trancado" ? { diasTrancados: dias.get(plano.id) ?? null, diasNoMes: totalDias } : {}),
      };
    })
    .sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR"));
}
