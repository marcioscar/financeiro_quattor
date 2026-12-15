import { useMemo, useState } from "react";
import { Link, useLoaderData, useSearchParams } from "react-router";
import type { Route } from "./+types/home";
import { contarCancelamentosNoMes } from "~/models/cancelamentos.server";
import { contarAlunosAtivos } from "~/models/alunos.server";
import {
	getDespesasFixasDoMes,
	getDespesasPorCategoriaDoMes,
	getContasAPagarNoPeriodo,
	getDespesasTotaisDoMes,
	getVencimentosDoDia,
} from "~/models/despesas.server";
import { getFaturamentoDoMes } from "~/models/receitas.server";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { Badge } from "~/components/ui/badge";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Barcode, CircleCheck, DollarSign, PiggyBank, Receipt, Users } from "lucide-react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
	CabecalhoPagina,
	FaixaIndicadores,
	formatPct,
	GradeKpis,
	Kpi,
	LinhaVariacao,
	MiniKpi,
	Pagina,
	variacao,
} from "~/components/pagina";
import type { ChartConfig } from "~/components/ui/chart";
import {
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
	ChartTooltipContent,
} from "~/components/ui/chart";
import { formatarDiaVencimento, hojeDataCivilUTC } from "~/lib/despesas-calendar";
import { sincronizarDespesasSalarios } from "~/models/folha-despesas.server";

const MESES_NOME = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

const MESES = [
	"Janeiro",
	"Fevereiro",
	"Março",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
];

function obterAnosDisponiveis(): number[] {
	const anoAtual = new Date().getFullYear();
	const anos: number[] = [];
	for (let a = anoAtual; a >= anoAtual - 3; a--) anos.push(a);
	return anos;
}

export function meta({}: Route.MetaArgs) {
	return [{ title: "Painel — Financeiro Quattor" }, { name: "description", content: "Financeiro Quattor" }];
}

export async function loader({ request }: Route.LoaderArgs) {
	// Salários pagos na folha entram nas despesas do mês antes de somar os KPIs.
	await sincronizarDespesasSalarios();

	const url = new URL(request.url);
	const mesParam = url.searchParams.get("mes");
	const anoParam = url.searchParams.get("ano");

	const hoje = new Date();
	const mes =
		mesParam !== null && mesParam !== ""
			? Math.min(12, Math.max(1, parseInt(mesParam, 10) || hoje.getMonth() + 1))
			: hoje.getMonth() + 1;
	const ano =
		anoParam !== null && anoParam !== ""
			? parseInt(anoParam, 10) || hoje.getFullYear()
			: hoje.getFullYear();

	const dataReferencia = new Date(ano, mes - 1, 1);

	// Dados para gráfico: últimos 12 meses (incluindo o mês selecionado)
	const quantidadeMeses = 12;
	const mesesChart: { mes: number; ano: number; mesLabel: string }[] = [];
	for (let i = quantidadeMeses - 1; i >= 0; i--) {
		const d = new Date(ano, mes - 1 - i, 1);
		const m = d.getMonth() + 1;
		const a = d.getFullYear();
		mesesChart.push({
			mes: m,
			ano: a,
			mesLabel: MESES_NOME[m - 1] + "/" + String(a).slice(-2),
		});
	}

	const evolucaoFinanceira = await Promise.all(
		mesesChart.map(async ({ mes: m, ano: a, mesLabel }) => {
			const dataRef = new Date(a, m - 1, 1);
			const [receitas, despesas] = await Promise.all([
				getFaturamentoDoMes(dataRef),
				getDespesasTotaisDoMes(a, m),
			]);
			return { mesLabel, receitas, despesas };
		}),
	);

	const [
		alunosResult,
		cancelamentosResult,
		despesasFixas,
		faturamentoMes,
		despesasTotaisMes,
		composicaoDespesas,
		vencimentos,
	] = await Promise.all([
		contarAlunosAtivos(),
		contarCancelamentosNoMes(ano, mes),
		getDespesasFixasDoMes(ano, mes),
		getFaturamentoDoMes(dataReferencia),
		getDespesasTotaisDoMes(ano, mes),
		getDespesasPorCategoriaDoMes(ano, mes),
		getVencimentosDoDia(),
	]);

	// Mês em andamento: comparar com o mês anterior fechado não diz nada; o
	// ticket médio e o ponto de equilíbrio usam o último mês completo.
	const hojeCivil = hojeDataCivilUTC();
	const mesCorrente = ano === hojeCivil.getUTCFullYear() && mes === hojeCivil.getUTCMonth() + 1;
	const diaDoMes = hojeCivil.getUTCDate();
	const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
	const ultimoDia = `${ano}-${String(mes).padStart(2, "0")}-${String(diasNoMes).padStart(2, "0")}`;
	const inicioMes = `${ano}-${String(mes).padStart(2, "0")}-01`;
	const mesAnterior = new Date(Date.UTC(ano, mes - 2, 1));
	const [emAberto, despesasFixasAnterior] = await Promise.all([
		getContasAPagarNoPeriodo(inicioMes, ultimoDia),
		mesCorrente
			? getDespesasFixasDoMes(mesAnterior.getUTCFullYear(), mesAnterior.getUTCMonth() + 1)
			: Promise.resolve(0),
	]);

	return {
		mes,
		ano,
		evolucaoFinanceira,
		composicaoDespesas,
		totalAlunosAtivos: alunosResult.total,
		erroAlunos: alunosResult.erro,
		totalCancelamentos: cancelamentosResult.total,
		erroCancelamentos: cancelamentosResult.erro,
		despesasFixasMes: despesasFixas,
		faturamentoMes,
		despesasTotaisMes,
		vencimentos,
		mesCorrente,
		diaDoMes,
		diasNoMes,
		despesasFixasAnterior,
		emAbertoMes: {
			total: emAberto.reduce((acc, d) => acc + Number(d.valor || 0), 0),
			quantidade: emAberto.length,
		},
	};
}



const formatBRL = (v: number) =>
	new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

const formatBRLCurto = (v: number) =>
	new Intl.NumberFormat("pt-BR", {
		style: "currency",
		currency: "BRL",
		notation: "compact",
		maximumFractionDigits: 1,
	}).format(v);

const PERIODOS_GRAFICO = [
	{ valor: 12, rotulo: "12 meses" },
	{ valor: 6, rotulo: "6 meses" },
	{ valor: 3, rotulo: "3 meses" },
] as const;

export default function Home() {
	const [searchParams, setSearchParams] = useSearchParams();
	const {
		mes,
		ano,
		evolucaoFinanceira,
		composicaoDespesas,
		totalAlunosAtivos,
		erroAlunos,
		totalCancelamentos,
		erroCancelamentos,
		despesasFixasMes,
		faturamentoMes,
		despesasTotaisMes,
		vencimentos,
		mesCorrente,
		diaDoMes,
		diasNoMes,
		despesasFixasAnterior,
		emAbertoMes,
	} = useLoaderData<typeof loader>();

	const anterior = evolucaoFinanceira[evolucaoFinanceira.length - 2];
	const lucroLiquido = faturamentoMes - despesasTotaisMes;
	const lucroAnterior = anterior ? anterior.receitas - anterior.despesas : 0;
	const margemLucro = faturamentoMes > 0 ? (lucroLiquido / faturamentoMes) * 100 : 0;
	// Mês em andamento: base no último mês fechado.
	const usarAnterior = mesCorrente && Boolean(anterior);
	const faturamentoBase = usarAnterior ? anterior.receitas : faturamentoMes;
	const fixasBase = usarAnterior ? despesasFixasAnterior : despesasFixasMes;
	const ticketMedio = totalAlunosAtivos > 0 ? faturamentoBase / totalAlunosAtivos : 0;
	const pontoEquilibrio = ticketMedio > 0 ? Math.ceil(fixasBase / ticketMedio) : 0;
	const evasao = totalAlunosAtivos > 0 ? (totalCancelamentos / totalAlunosAtivos) * 100 : 0;
	const nomeMesAnterior = anterior?.mesLabel.split("/")[0].toLowerCase();
	const nomeMes = MESES[mes - 1].toLowerCase();

	const pctFaturamento = mesCorrente ? null : variacao(faturamentoMes, anterior?.receitas ?? 0);
	const pctDespesas = mesCorrente ? null : variacao(despesasTotaisMes, anterior?.despesas ?? 0);
	const pctLucro = mesCorrente ? null : variacao(lucroLiquido, lucroAnterior);
	// Mini-gráficos: 12 meses, sem o mês em andamento (parcial puxaria a linha para baixo).
	const historico = mesCorrente ? evolucaoFinanceira.slice(0, -1) : evolucaoFinanceira;

	const chartConfig = {
		// Azul x laranja (validados para daltonismo; verde/vermelho ficam para "bom/ruim").
		receitas: { label: "Receitas", theme: { light: "#257de0", dark: "#338ced" } },
		despesas: { label: "Despesas", theme: { light: "#f47230", dark: "#e76624" } },
	} satisfies ChartConfig;
	const [periodo, setPeriodo] = useState<number>(12);
	const dadosGrafico = evolucaoFinanceira.slice(-periodo);

	const composicao = useMemo(() => {
		const total = composicaoDespesas.reduce((s, x) => s + x.valor, 0);
		const ordenadas = [...composicaoDespesas].sort((a, b) => b.valor - a.valor);
		const principais = ordenadas.slice(0, 7);
		const resto = ordenadas.slice(7).reduce((s, x) => s + x.valor, 0);
		const linhas = resto > 0 ? [...principais, { conta: "Outras", valor: resto }] : principais;
		return { total, linhas: linhas.map((l) => ({ ...l, pct: total > 0 ? (l.valor / total) * 100 : 0 })) };
	}, [composicaoDespesas]);

	const anosDisponiveis = useMemo(() => {
		const base = obterAnosDisponiveis();
		return base.includes(ano) ? base : [ano, ...base].sort((a, b) => b - a);
	}, [ano]);

	function mudarPeriodo(nome: "mes" | "ano", valor: string) {
		const params = new URLSearchParams(searchParams);
		params.set(nome, valor);
		if (!params.has("mes")) params.set("mes", String(mes));
		if (!params.has("ano")) params.set("ano", String(ano));
		setSearchParams(params);
	}

	return (
		<Pagina>
			<CabecalhoPagina
				titulo='Painel'
				descricao={`Resultado de ${nomeMes} de ${ano}${mesCorrente ? " · mês em andamento" : ""}`}>
					<Select value={String(mes)} onValueChange={(v) => mudarPeriodo("mes", v)}>
						<SelectTrigger className='w-[140px] bg-background'>
							<SelectValue placeholder='Mês' />
						</SelectTrigger>
						<SelectContent>
							{MESES.map((nome, i) => (
								<SelectItem key={nome} value={String(i + 1)}>
									{nome}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<Select value={String(ano)} onValueChange={(v) => mudarPeriodo("ano", v)}>
						<SelectTrigger className='w-[100px] bg-background'>
							<SelectValue placeholder='Ano' />
						</SelectTrigger>
						<SelectContent>
							{anosDisponiveis.map((a) => (
								<SelectItem key={a} value={String(a)}>
									{a}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
			</CabecalhoPagina>

			<GradeKpis>
				<Kpi
					titulo='Faturamento'
					icone={DollarSign}
					tom='azul'
					valor={formatBRL(faturamentoMes)}
					linha={
						mesCorrente ? (
							<span>parcial · dia {diaDoMes} de {diasNoMes}</span>
						) : (
							<LinhaVariacao pct={pctFaturamento} contra={nomeMesAnterior ?? ""} />
						)
					}
					historico={historico.map((m) => m.receitas)}
				/>
				<Kpi
					titulo='Despesas'
					icone={Receipt}
					tom='laranja'
					valor={formatBRL(despesasTotaisMes)}
					linha={
						mesCorrente ? (
							<span>lançadas para {nomeMes}</span>
						) : (
							<LinhaVariacao pct={pctDespesas} contra={nomeMesAnterior ?? ""} bomQuandoSobe={false} />
						)
					}
					historico={historico.map((m) => m.despesas)}
				/>
				<Kpi
					titulo='Lucro líquido'
					icone={PiggyBank}
					tom={lucroLiquido >= 0 ? "verde" : "vermelho"}
					valor={formatBRL(lucroLiquido)}
					valorClasse={lucroLiquido < 0 ? "text-rose-600" : ""}
					linha={
						mesCorrente ? (
							<span>parcial · a folha sai no início do mês</span>
						) : (
							<>
								<LinhaVariacao pct={pctLucro} contra={nomeMesAnterior ?? ""} />
								{faturamentoMes > 0 ? <span>· margem {formatPct(margemLucro)}</span> : null}
							</>
						)
					}
					historico={historico.map((m) => m.receitas - m.despesas)}
				/>
				<Kpi
					titulo='Alunos ativos'
					icone={Users}
					tom='violeta'
					erro={erroAlunos}
					valor={totalAlunosAtivos.toLocaleString("pt-BR")}
					linha={<span>com plano vigente hoje</span>}
				/>
			</GradeKpis>

			<FaixaIndicadores>
					<MiniKpi
						titulo='Ticket médio'
						erro={erroAlunos}
						valor={ticketMedio > 0 ? formatBRL(ticketMedio) : "—"}
						nota={`faturamento${usarAnterior ? ` de ${nomeMesAnterior}` : ""} ÷ alunos`}
					/>
					<MiniKpi
						titulo='Ponto de equilíbrio'
						erro={erroAlunos}
						valor={pontoEquilibrio > 0 ? `${pontoEquilibrio.toLocaleString("pt-BR")} alunos` : "—"}
						nota={
							pontoEquilibrio > 0 ? (
								totalAlunosAtivos >= pontoEquilibrio ? (
									<span className='text-emerald-600 dark:text-emerald-400'>
										{(totalAlunosAtivos - pontoEquilibrio).toLocaleString("pt-BR")} acima
									</span>
								) : (
									<span className='text-rose-600'>
										faltam {(pontoEquilibrio - totalAlunosAtivos).toLocaleString("pt-BR")}
									</span>
								)
							) : null
						}
					/>
					<MiniKpi
						titulo='Evasão no mês'
						erro={erroCancelamentos}
						valor={totalAlunosAtivos > 0 ? formatPct(evasao, 2) : "—"}
						nota={`${totalCancelamentos} ${totalCancelamentos === 1 ? "cancelamento" : "cancelamentos"}`}
					/>
					<MiniKpi
						titulo='Em aberto no mês'
						valor={formatBRL(emAbertoMes.total)}
						nota={
							<Link to='/contas' className='underline-offset-4 hover:underline'>
								{emAbertoMes.quantidade} {emAbertoMes.quantidade === 1 ? "conta a pagar" : "contas a pagar"}
							</Link>
						}
					/>
			</FaixaIndicadores>

			<div className='grid grid-cols-1 gap-4 lg:grid-cols-3'>
				<Card className='@container/card shadow-xs lg:col-span-2'>
					<CardHeader>
						<CardTitle>Receitas x despesas</CardTitle>
						<CardDescription>Total por mês, últimos {periodo} meses</CardDescription>
						<CardAction>
							<div className='inline-flex rounded-md border p-0.5'>
								{PERIODOS_GRAFICO.map((p) => (
									<button
										tabIndex={0}
										key={p.valor}
										type='button'
										onClick={() => setPeriodo(p.valor)}
										className={`rounded-sm px-2.5 py-1 text-sm transition-colors ${
											periodo === p.valor
												? "bg-accent font-medium text-accent-foreground"
												: "text-muted-foreground hover:text-foreground"
										}`}>
										{p.rotulo}
									</button>
								))}
							</div>
						</CardAction>
					</CardHeader>
					<CardContent className='px-2 pt-4 sm:px-6 sm:pt-6'>
						<ChartContainer config={chartConfig} className='aspect-auto h-[300px] w-full'>
							<AreaChart data={dadosGrafico}>
								<defs>
									<linearGradient id='fillReceitas' x1='0' y1='0' x2='0' y2='1'>
										<stop offset='5%' stopColor='var(--color-receitas)' stopOpacity={0.5} />
										<stop offset='95%' stopColor='var(--color-receitas)' stopOpacity={0.05} />
									</linearGradient>
									<linearGradient id='fillDespesas' x1='0' y1='0' x2='0' y2='1'>
										<stop offset='5%' stopColor='var(--color-despesas)' stopOpacity={0.5} />
										<stop offset='95%' stopColor='var(--color-despesas)' stopOpacity={0.05} />
									</linearGradient>
								</defs>
								<CartesianGrid vertical={false} />
								<XAxis dataKey='mesLabel' tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
								<YAxis
									tickLine={false}
									axisLine={false}
									tickMargin={8}
									width={84}
									tickFormatter={(v) => formatBRLCurto(v as number)}
								/>
								<ChartTooltip
									cursor={false}
									content={
										<ChartTooltipContent
											indicator='dot'
											formatter={(value, name) => (
												<div className='flex w-full items-center justify-between gap-4'>
													<span className='text-muted-foreground'>
														{chartConfig[name as keyof typeof chartConfig]?.label ?? name}
													</span>
													<span className='font-mono font-medium tabular-nums'>
														{formatBRL(value as number)}
													</span>
												</div>
											)}
										/>
									}
								/>
								<Area
									dataKey='despesas'
									type='monotone'
									fill='url(#fillDespesas)'
									stroke='var(--color-despesas)'
									strokeWidth={2}
								/>
								<Area
									dataKey='receitas'
									type='monotone'
									fill='url(#fillReceitas)'
									stroke='var(--color-receitas)'
									strokeWidth={2}
								/>
								<ChartLegend content={<ChartLegendContent />} />
							</AreaChart>
						</ChartContainer>
					</CardContent>
				</Card>

				<Card className='shadow-xs'>
					<CardHeader>
						<CardTitle>Para onde foi o dinheiro</CardTitle>
						<CardDescription>Despesas de {nomeMes} por categoria</CardDescription>
						<CardAction>
							<Badge variant='outline'>{formatBRL(composicao.total)}</Badge>
						</CardAction>
					</CardHeader>
					<CardContent>
						{composicao.linhas.length ? (
							<ul className='flex flex-col gap-3'>
								{composicao.linhas.map((l) => (
									<li key={l.conta}>
										<div className='mb-1 flex items-baseline justify-between gap-3 text-sm'>
											<span className='truncate font-medium'>{l.conta}</span>
											<span className='shrink-0 tabular-nums text-muted-foreground'>
												<span className='font-medium text-foreground'>{formatBRL(l.valor)}</span> ·{" "}
												{formatPct(l.pct, 0)}
											</span>
										</div>
										<div className='h-2 overflow-hidden rounded-full bg-muted'>
											<div
												className='h-full rounded-full bg-[#f47230] dark:bg-[#e76624]'
												style={{ width: `${Math.max(l.pct, 1)}%` }}
											/>
										</div>
									</li>
								))}
							</ul>
						) : (
							<p className='py-8 text-center text-sm text-muted-foreground'>Nenhuma despesa no mês</p>
						)}
					</CardContent>
				</Card>
			</div>

			<VencimentosCard vencimentos={vencimentos} />
		</Pagina>
	);
}

function VencimentosCard({
	vencimentos,
}: {
	vencimentos: Awaited<ReturnType<typeof loader>>["vencimentos"];
}) {
	const { de, ate, itens, total } = vencimentos;
	const periodo = de === ate ? "hoje" : `de ${formatarDiaVencimento(de)} a ${formatarDiaVencimento(ate)}`;

	return (
		<Card className='shadow-xs'>
			<CardHeader>
				<CardTitle>Vencimentos {periodo}</CardTitle>
				<CardDescription>
					{itens.length
						? `${itens.length} ${itens.length === 1 ? "título" : "títulos"} a pagar`
						: `Nenhum título vencendo ${periodo}`}
				</CardDescription>
				<CardAction>
					{itens.length ? (
						<Badge variant='outline' className='text-sm font-semibold tabular-nums'>
							{formatBRL(total)}
						</Badge>
					) : (
						<Badge variant='outline'>
							<CircleCheck className='text-emerald-600' /> em dia
						</Badge>
					)}
				</CardAction>
			</CardHeader>
			<CardContent>
				{itens.length ? (
					<div className='overflow-hidden rounded-lg border'>
						<Table>
							<TableHeader className='bg-muted'>
								<TableRow>
									{de !== ate ? <TableHead className='w-20'>Dia</TableHead> : null}
									<TableHead>Descrição</TableHead>
									<TableHead>Conta</TableHead>
									<TableHead className='text-right'>Valor</TableHead>
									<TableHead className='w-10' />
								</TableRow>
							</TableHeader>
							<TableBody>
								{itens.map((item) => (
									<TableRow key={item.id}>
										{de !== ate ? (
											<TableCell className='text-muted-foreground'>
												{item.data ? formatarDiaVencimento(item.data) : "—"}
											</TableCell>
										) : null}
										<TableCell className='max-w-[220px] truncate font-medium'>
											{item.descricao || item.conta || "—"}
										</TableCell>
										<TableCell>
											{item.conta ? (
												<Badge variant='outline' className='px-1.5 text-muted-foreground'>
													{item.conta}
												</Badge>
											) : null}
										</TableCell>
										<TableCell className='text-right tabular-nums'>{formatBRL(item.valor)}</TableCell>
										<TableCell>
											{item.boleto && /^https?:\/\//.test(item.boleto) ? (
												<a
													href={item.boleto}
													target='_blank'
													rel='noopener noreferrer'
													title='Ver boleto'
													className='inline-flex rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground'>
													<Barcode className='size-4' />
												</a>
											) : null}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				) : (
					<p className='text-sm text-muted-foreground'>
						<Link to='/contas' className='underline-offset-4 hover:underline'>
							Ver contas a pagar
						</Link>
					</p>
				)}
			</CardContent>
			{itens.length ? (
				<CardFooter className='text-sm'>
					<Link to='/contas' className='text-muted-foreground underline-offset-4 hover:underline'>
						Abrir contas a pagar
					</Link>
				</CardFooter>
			) : null}
		</Card>
	);
}
