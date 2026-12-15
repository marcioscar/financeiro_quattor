import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, FileDown, Loader2, Plus, RefreshCw, Save, Users, Wallet } from "lucide-react";
import { Form, useFetcher, useNavigation, useSearchParams } from "react-router";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { getColumnsRepasse } from "./columns-repasse";
import { criarLinhaManual } from "./repasse-edicao";
import { calcularResumoRepasse, formatarCentavos } from "./plano-preco-mensal";
import { formatarPercentual } from "./periodo";
import { permiteFiltroProfessor, type FiltroPlano, type FiltroPlanoId } from "./plano-filtros";
import { LIMIAR_DIVERGENCIA, type DivergenciaSnapshot } from "./divergencia-snapshot";
import { MESES, anosDisponiveis, selectClass } from "./periodo";
import type { ClienteForaRow, ClienteRepasseRow } from "./buscar-clientes-plano.server";
import { AlunosForaCard } from "./alunos-fora-card";


type LoaderData = {
  planoSelecionado: FiltroPlanoId | null;
  professorSelecionado: string | null;
  mes: number;
  ano: number;
  fonte: "banco" | "live" | null;
  gravadoEm: string | null;
  clientes: ClienteRepasseRow[];
  clientesFora: ClienteForaRow[];
  professoresDisponiveis: string[];
  divergencia: DivergenciaSnapshot | null;
  erro: string | null;
};

type ActionData =
  | { success?: boolean; error?: string; mes?: number; ano?: number; totalAlunos?: number; totalRepasseCentavos?: number }
  | null
  | undefined;

interface RepasseProfessoresPageProps {
  planos: FiltroPlano[];
  loaderData: LoaderData;
  actionData: ActionData;
}

export function RepasseProfessoresPage({ planos, loaderData, actionData }: RepasseProfessoresPageProps) {
  const {
    planoSelecionado,
    professorSelecionado,
    mes,
    ano,
    fonte,
    gravadoEm,
    clientes,
    clientesFora,
    professoresDisponiveis,
    divergencia,
    erro,
  } = loaderData;
  const [searchParams] = useSearchParams();
  const navigation = useNavigation();
  const fetcher = useFetcher<ActionData>();
  const carregando = navigation.state === "loading";
  const gravando = fetcher.state !== "idle";

  const [linhas, setLinhas] = useState<ClienteRepasseRow[]>(clientes);
  const [busca, setBusca] = useState("");
  const posSalvamentoProcessado = useRef(false);

  const filtroAtual = planoSelecionado ? planos.find((p) => p.id === planoSelecionado) : undefined;
  const mostrarFiltroProfessor = planoSelecionado ? permiteFiltroProfessor(planoSelecionado) : false;

  useEffect(() => {
    if (!carregando) {
      setLinhas(clientes);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planoSelecionado, professorSelecionado, mes, ano, fonte, clientes, carregando]);

  useEffect(() => {
    if (posSalvamentoProcessado.current) return;
    if (fetcher.state !== "idle" || !fetcher.data?.success) return;
    posSalvamentoProcessado.current = true;
  }, [fetcher.data, fetcher.state]);

  useEffect(() => {
    if (fetcher.state === "submitting" || fetcher.state === "loading") {
      posSalvamentoProcessado.current = false;
    }
  }, [fetcher.state]);

  const resumo = useMemo(() => calcularResumoRepasse(linhas), [linhas]);
  const alunoIdsNaLista = useMemo(
    () => new Set(linhas.map((l) => l.alunoId).filter((id): id is string => Boolean(id))),
    [linhas],
  );

  const columns = useMemo(
    () =>
      getColumnsRepasse({
        onUpdate: (id, patch) => {
          setLinhas((atual) => atual.map((linha) => (linha.id === id ? { ...linha, ...patch } : linha)));
        },
        onRemove: (id) => {
          setLinhas((atual) => atual.filter((linha) => linha.id !== id));
        },
      }),
    [],
  );

  const table = useReactTable({
    data: linhas,
    columns,
    state: { globalFilter: busca },
    onGlobalFilterChange: setBusca,
    globalFilterFn: "includesString",
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  function adicionarLinha() {
    setLinhas((atual) => [criarLinhaManual(filtroAtual?.label ?? ""), ...atual]);
  }

  function incluirAlunoFora({ motivo: _motivo, statusPlano: _status, dataCancelamento: _cancelamento, ...cliente }: ClienteForaRow) {
    // Incluir à mão é decisão de pagar cheio: some o desconto de trancamento.
    setLinhas((atual) => [{ ...cliente, diasTrancados: null, diasNoMes: null }, ...atual]);
  }

  function gravarNoBanco() {
    if (!planoSelecionado) return;
    fetcher.submit(
      {
        intent: "gravar",
        plano: planoSelecionado,
        professor: professorSelecionado ?? "todos",
        mes: String(mes),
        ano: String(ano),
        dados: JSON.stringify(linhas),
      },
      { method: "post" },
    );
  }

  function montarUrlComFonte(fonteParam: string | null): string {
    const params = new URLSearchParams(searchParams);
    if (fonteParam) params.set("fonte", fonteParam);
    else params.delete("fonte");
    return `?${params.toString()}`;
  }

  function montarUrlPdf(): string {
    const params = new URLSearchParams();
    if (planoSelecionado) params.set("plano", planoSelecionado);
    params.set("professor", professorSelecionado ?? "todos");
    params.set("mes", String(mes));
    params.set("ano", String(ano));
    return `/repasse-professores.pdf?${params.toString()}`;
  }

  const mesSalvoLabel = actionData?.mes ? MESES.find((m) => m.valor === actionData.mes)?.label : null;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Filtros</CardTitle>
        </CardHeader>
        <CardContent>
          <Form method="get" className="flex flex-wrap items-end gap-4">
            <div className="grid gap-1.5">
              <label htmlFor="plano" className="text-sm font-medium">
                Plano
              </label>
              <select tabIndex={0} id="plano" name="plano" className={selectClass} defaultValue={planoSelecionado ?? ""} required>
                <option value="" disabled>
                  Selecione
                </option>
                {planos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {mostrarFiltroProfessor && (
              <div className="grid gap-1.5">
                <label htmlFor="professor" className="text-sm font-medium">
                  Professor
                </label>
                <select
                  tabIndex={0}
                  id="professor"
                  name="professor"
                  className={selectClass}
                  defaultValue={professorSelecionado ?? "todos"}
                >
                  <option value="todos">Todos os professores</option>
                  {professoresDisponiveis.map((nome) => (
                    <option key={nome} value={nome}>
                      {nome}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid gap-1.5">
              <label htmlFor="mes" className="text-sm font-medium">
                Mês
              </label>
              <select tabIndex={0} id="mes" name="mes" className={selectClass} defaultValue={String(mes)}>
                {MESES.map((m) => (
                  <option key={m.valor} value={m.valor}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="ano" className="text-sm font-medium">
                Ano
              </label>
              <select tabIndex={0} id="ano" name="ano" className={selectClass} defaultValue={String(ano)}>
                {anosDisponiveis().map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <Button type="submit">Filtrar</Button>

            {carregando && (
              <div className="flex items-center gap-2 pb-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Carregando…
              </div>
            )}
          </Form>
        </CardContent>
      </Card>

      {!planoSelecionado && (
        <Alert>
          <AlertCircle />
          <AlertTitle>Selecione um plano</AlertTitle>
          <AlertDescription>
            Escolha uma das modalidades pra consultar os alunos ativos e o repasse do mês.
          </AlertDescription>
        </Alert>
      )}

      {erro && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Erro na consulta</AlertTitle>
          <AlertDescription>{erro}</AlertDescription>
        </Alert>
      )}

      {planoSelecionado && !erro && divergencia && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Este fechamento está desatualizado</AlertTitle>
          <AlertDescription>
            O que está gravado tem {divergencia.alunosGravados} aluno
            {divergencia.alunosGravados !== 1 ? "s" : ""} e{" "}
            {formatarCentavos(divergencia.receitaGravadaCentavos)} de mensalidade; hoje são{" "}
            {divergencia.alunosAoVivo} aluno{divergencia.alunosAoVivo !== 1 ? "s" : ""} e{" "}
            {formatarCentavos(divergencia.receitaAoVivoCentavos)} ({divergencia.deltaCentavos > 0 ? "+" : ""}
            {formatarPercentual(divergencia.deltaPercentual)}, acima do limite de{" "}
            {formatarPercentual(LIMIAR_DIVERGENCIA)}). Use "Recalcular" e grave de novo se o mês ainda não foi pago —
            se já foi, o gravado é o certo e este aviso é só informação.
          </AlertDescription>
        </Alert>
      )}

      {planoSelecionado && !erro && (
        <>
          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-lg">
                <Wallet className="size-5 shrink-0 text-orange-500" />
                Resumo do repasse
              </CardTitle>
              <CardDescription>
                {filtroAtual?.label}
                {mostrarFiltroProfessor && professorSelecionado && professorSelecionado !== "todos"
                  ? ` — Professor: ${professorSelecionado}`
                  : mostrarFiltroProfessor
                    ? " — Todos os professores"
                    : ""}
                {fonte === "banco"
                  ? gravadoEm
                    ? ` — Salvo em ${new Date(gravadoEm).toLocaleString("pt-BR")}`
                    : " — Salvo no banco"
                  : fonte === "live"
                    ? " — Calculado agora (não salvo)"
                    : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="text-sm text-muted-foreground flex items-center gap-1">
                    <Users className="size-3.5" /> Alunos filtrados
                  </p>
                  <p className="text-2xl font-bold">{resumo.totalAlunos}</p>
                </div>
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="text-sm text-muted-foreground">Repasse professor (50%)</p>
                  <p className="text-2xl font-bold text-orange-500">
                    {formatarCentavos(resumo.totalRepasseCentavos)}
                  </p>
                </div>
              </div>

              {resumo.alunosSemMensalidade > 0 && (
                <p className="text-sm text-amber-600 dark:text-amber-400">
                  {resumo.alunosSemMensalidade} aluno{resumo.alunosSemMensalidade !== 1 ? "s" : ""} sem mensalidade
                  calculável (não entram no total de repasse) — nome do plano não indica a duração (ex.: "ASSINATURA"
                  sem período).
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                <Button type="button" variant="outline" disabled={resumo.totalAlunos === 0} asChild>
                  <a href={montarUrlPdf()} target="_blank" rel="noopener noreferrer">
                    <FileDown className="mr-2 size-4" />
                    Gerar PDF
                  </a>
                </Button>
                {fonte === "banco" && (
                  <Button type="button" variant="outline" disabled={carregando} asChild>
                    <a href={montarUrlComFonte("live")}>
                      <RefreshCw className="mr-2 size-4" />
                      Recalcular
                    </a>
                  </Button>
                )}
                <Button type="button" disabled={gravando || resumo.totalAlunos === 0} onClick={gravarNoBanco}>
                  {gravando ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                  {gravando ? "Gravando…" : fonte === "banco" ? "Atualizar no banco" : "Gravar no banco"}
                </Button>
              </div>

              {fetcher.data?.error && (
                <Alert variant="destructive">
                  <AlertCircle />
                  <AlertTitle>Erro ao gravar</AlertTitle>
                  <AlertDescription>{fetcher.data.error}</AlertDescription>
                </Alert>
              )}

              {fetcher.data?.success && fetcher.state === "idle" && (
                <Alert>
                  <AlertCircle />
                  <AlertTitle>Gravado com sucesso</AlertTitle>
                  <AlertDescription>
                    {fetcher.data.totalAlunos} aluno{fetcher.data.totalAlunos !== 1 ? "s" : ""} salvos para{" "}
                    {mesSalvoLabel}/{fetcher.data.ano} — total de repasse{" "}
                    {formatarCentavos(fetcher.data.totalRepasseCentavos ?? 0)}.
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="Filtrar por cliente, plano, professor..."
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="max-w-sm"
              />
              <Button type="button" variant="outline" size="sm" onClick={adicionarLinha}>
                <Plus className="mr-2 size-4" />
                Adicionar aluno
              </Button>
            </div>

            <div className="overflow-hidden rounded-md border">
              <Table>
                <TableHeader>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <TableHead key={header.id}>
                          {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      ))}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.length ? (
                    table.getRowModel().rows.map((row) => (
                      <TableRow key={row.id}>
                        {row.getVisibleCells().map((cell) => (
                          <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                        ))}
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={columns.length} className="h-24 text-center">
                        Nenhum aluno encontrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
                Anterior
              </Button>
              <Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
                Próxima
              </Button>
            </div>
          </div>

          <AlunosForaCard
            clientesFora={clientesFora}
            mesLabel={MESES.find((m) => m.valor === mes)?.label ?? ""}
            alunoIdsNaLista={alunoIdsNaLista}
            onIncluir={incluirAlunoFora}
          />

        </>
      )}
    </div>
  );
}
