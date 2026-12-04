import type { Route } from "./+types/repasse-professores";
import {
  carregarRepasse,
  salvarRepasseMes,
} from "~/features/repasse-professores/repasse-contratos.server";
import { parseClientesGravacao } from "~/features/repasse-professores/repasse-edicao";
import {
  FILTROS_PLANO,
  getFiltroPlanoPorId,
  permiteFiltroProfessor,
} from "~/features/repasse-professores/plano-filtros";
import { compararSnapshot } from "~/features/repasse-professores/divergencia-snapshot";
import {
  buscarClientesForaDoMes,
  filtrarClientesPorProfessor,
  type ClienteForaRow,
} from "~/features/repasse-professores/buscar-clientes-plano.server";
import { RepasseProfessoresPage } from "~/features/repasse-professores/repasse-professores-page";

export function meta() {
  return [{ title: "Repasse de professores — Financeiro Quattor" }];
}

function parseMesAno(mesParam: string | null, anoParam: string | null): { mes: number; ano: number } {
  const hoje = new Date();
  const mes = mesParam ? Number.parseInt(mesParam, 10) : hoje.getMonth() + 1;
  const ano = anoParam ? Number.parseInt(anoParam, 10) : hoje.getFullYear();
  return {
    mes: mes >= 1 && mes <= 12 ? mes : hoje.getMonth() + 1,
    ano: ano >= 2000 && ano <= 2100 ? ano : hoje.getFullYear(),
  };
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const planoParam = url.searchParams.get("plano");
  const professorParam = url.searchParams.get("professor");
  const { mes, ano } = parseMesAno(url.searchParams.get("mes"), url.searchParams.get("ano"));
  const forcarRecalculo = url.searchParams.get("fonte") === "live";

  const filtro = getFiltroPlanoPorId(planoParam);
  if (!filtro) {
    return {
      planoSelecionado: null,
      professorSelecionado: null,
      mes,
      ano,
      fonte: null as "banco" | "live" | null,
      gravadoEm: null as string | null,
      clientes: [],
      clientesFora: [] as ClienteForaRow[],
      professoresDisponiveis: [] as string[],
      divergencia: null,
      erro: null as string | null,
    };
  }

  const professorFiltro = permiteFiltroProfessor(filtro.id) ? (professorParam ?? "todos") : "todos";

  const { clientes, clientesAoVivo, professoresDisponiveis, fonte, gravadoEm } = await carregarRepasse(
    filtro.id,
    professorFiltro,
    { mes, ano },
    { forcarRecalculo },
  );

  const alunoIdsNaLista = new Set(clientes.map((c) => c.alunoId).filter((id): id is string => Boolean(id)));
  const clientesFora = filtrarClientesPorProfessor(
    await buscarClientesForaDoMes(filtro.id, { mes, ano }, alunoIdsNaLista),
    professorFiltro,
  );

  return {
    planoSelecionado: filtro.id,
    professorSelecionado: professorFiltro,
    mes,
    ano,
    fonte,
    gravadoEm: gravadoEm ? gravadoEm.toISOString() : null,
    clientes,
    clientesFora,
    professoresDisponiveis,
    // Só o que veio do banco pode estar velho: o ao vivo é ele mesmo.
    divergencia: fonte === "banco" ? compararSnapshot(clientes, clientesAoVivo) : null,
    erro: null,
  };
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return null;

  const formData = await request.formData();
  if (formData.get("intent") !== "gravar") return null;

  const planoParam = formData.get("plano");
  const professorParam = formData.get("professor");
  const mesParam = formData.get("mes");
  const anoParam = formData.get("ano");

  const filtro = getFiltroPlanoPorId(typeof planoParam === "string" ? planoParam : null);
  if (!filtro) {
    return { error: "Selecione um plano válido antes de gravar." };
  }

  const { mes, ano } = parseMesAno(
    typeof mesParam === "string" ? mesParam : null,
    typeof anoParam === "string" ? anoParam : null,
  );

  const professorFiltro =
    permiteFiltroProfessor(filtro.id) && typeof professorParam === "string" && professorParam
      ? professorParam
      : "todos";

  const dadosJson = formData.get("dados");
  if (typeof dadosJson !== "string" || !dadosJson) {
    return { error: "Dados da tabela não encontrados. Recarregue a página." };
  }

  const parseado = parseClientesGravacao(dadosJson);
  if ("error" in parseado) {
    return { error: parseado.error };
  }

  try {
    const salvo = await salvarRepasseMes({
      mes,
      ano,
      planoFiltro: filtro.id,
      professorFiltro,
      clientes: parseado.clientes,
    });

    return {
      success: true,
      mes,
      ano,
      totalAlunos: salvo.totalAlunos,
      totalRepasseCentavos: salvo.totalRepasseCentavos,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Não foi possível gravar o repasse.";
    return { error: msg };
  }
}

export default function GerencialRepasseProfessoresRoute({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main className="p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">Repasse de professores</h1>
        <p className="text-muted-foreground text-sm">
          Alunos ativos por modalidade, com o professor da turma e o repasse (50% da mensalidade) — pra fechar o
          pagamento do mês.
        </p>
      </div>
      <RepasseProfessoresPage
        planos={FILTROS_PLANO}
        loaderData={loaderData}
        actionData={actionData}
      />
    </main>
  );
}
