import { useMemo } from "react";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Badge } from "~/components/ui/badge";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import {
	AlertCircle,
	ArrowDownRight,
	ArrowUpRight,
	Barcode,
	CalendarClock,
	CircleCheck,
	DollarSign,
	HandCoins,
	PiggyBank,
	Receipt,
	Scale,
	Ticket,
	UserMinus,
	Users,
	type LucideIcon,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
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

	// Dados para gráfico: últimos 6 meses (incluindo o mês selecionado)
	const quantidadeMeses = 6;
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

const formatPct = (v: number, casas = 1) =>
	`${v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;

type Tom = "emerald" | "rose" | "sky" | "violet" | "amber" | "slate";

const TONS: Record<Tom, string> = {
	emerald: "bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950/40 dark:ring-emerald-900",
	rose: "bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-950/40 dark:ring-rose-900",
	sky: "bg-sky-50 text-sky-600 ring-sky-100 dark:bg-sky-950/40 dark:ring-sky-900",
	violet: "bg-violet-50 text-violet-600 ring-violet-100 dark:bg-violet-950/40 dark:ring-violet-900",
	amber: "bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950/40 dark:ring-amber-900",
	slate: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800/60 dark:ring-slate-700",
};

/** Variação contra o mês anterior. `bomQuandoSobe` false para despesas. */
function Variacao({ atual, anterior, bomQuandoSobe = true }: { atual: number; anterior: number; bomQuandoSobe?: boolean }) {
	if (!anterior) return null;
	const pct = ((atual - anterior) / Math.abs(anterior)) * 100;
	if (!Number.isFinite(pct)) return null;
	const sobe = pct >= 0;
	const bom = sobe === bomQuandoSobe;
	const Seta = sobe ? ArrowUpRight : ArrowDownRight;
	return (
		<span
			className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-medium ${
				bom
					? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
					: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
			}`}>
			<Seta className='size-3' />
			{formatPct(Math.abs(pct))}
		</span>
	);
}

function Kpi({
	titulo,
	icone: Icone,
	tom,
	valor,
	valorClasse,
	rodape,
	erro,
	destaque,
}: {
	titulo: string;
	icone: LucideIcon;
	tom: Tom;
	valor: React.ReactNode;
	valorClasse?: string;
	rodape?: React.ReactNode;
	erro?: string;
	destaque?: boolean;
}) {
	return (
		<Card className={`gap-0 py-0 shadow-xs transition-shadow hover:shadow-md ${destaque ? "" : "bg-card/60"}`}>
			<CardContent className={destaque ? "p-5" : "p-4"}>
				<div className='flex items-start justify-between gap-3'>
					<p className='text-sm font-medium text-muted-foreground'>{titulo}</p>
					<span className={`grid size-9 shrink-0 place-items-center rounded-lg ring-1 ${TONS[tom]}`}>
						<Icone className='size-[18px]' />
					</span>
				</div>
				{erro ? (
					<p className='mt-2 flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300'>
						<AlertCircle className='mt-0.5 size-4 shrink-0' />
						{erro}
					</p>
				) : (
					<>
						<p
							className={`mt-1 font-semibold tracking-tight tabular-nums ${destaque ? "text-[1.7rem]" : "text-2xl"} ${valorClasse ?? ""}`}>
							{valor}
						</p>
						{rodape ? (
							<div className='mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>{rodape}</div>
						) : null}
					</>
				)}
			</CardContent>
		</Card>
	);
}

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
	const parcial = (
		<span>
			parcial · dia {diaDoMes} de {diasNoMes}
		</span>
	);
	const comparar = (atual: number, ant: number, bomQuandoSobe = true) =>
		mesCorrente ? (
			parcial
		) : anterior ? (
			<>
				<Variacao atual={atual} anterior={ant} bomQuandoSobe={bomQuandoSobe} />
				<span>vs. {nomeMesAnterior}</span>
			</>
		) : null;

	const chartConfig = {
		// Azul x laranja (validados para daltonismo; verde/vermelho ficam para "bom/ruim").
		receitas: { label: "Receitas", theme: { light: "#257de0", dark: "#338ced" } },
		despesas: { label: "Despesas", theme: { light: "#f47230", dark: "#e76624" } },
	} satisfies ChartConfig;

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
		<div className='mx-auto flex max-w-7xl flex-col gap-6'>
			<div className='flex flex-wrap items-end justify-between gap-4'>
				<div>
					<h1 className='text-2xl font-semibold tracking-tight'>Painel</h1>
					<p className='text-sm text-muted-foreground'>
						Resultado de {MESES[mes - 1].toLowerCase()} de {ano}
						{mesCorrente ? " · mês em andamento" : ""}
					</p>
				</div>
				<div className='flex items-center gap-2'>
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
				</div>
			</div>

			<div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
				<Kpi
					destaque
					titulo='Faturamento'
					icone={DollarSign}
					tom='emerald'
					valor={formatBRL(faturamentoMes)}
					rodape={comparar(faturamentoMes, anterior?.receitas ?? 0)}
				/>
				<Kpi
					destaque
					titulo='Despesas'
					icone={Receipt}
					tom='rose'
					valor={formatBRL(despesasTotaisMes)}
					rodape={comparar(despesasTotaisMes, anterior?.despesas ?? 0, false)}
				/>
				<Kpi
					destaque
					titulo='Lucro líquido'
					icone={PiggyBank}
					tom={lucroLiquido >= 0 ? "sky" : "rose"}
					valor={formatBRL(lucroLiquido)}
					valorClasse={lucroLiquido >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600"}
					rodape={
						<>
							<span className='font-medium text-foreground'>
								{faturamentoMes > 0 ? `margem ${formatPct(margemLucro)}` : "sem faturamento"}
							</span>
							{!mesCorrente && anterior ? (
								<>
									<span>·</span>
									<Variacao atual={lucroLiquido} anterior={lucroAnterior} />
								</>
							) : null}
						</>
					}
				/>
				<Kpi
					destaque
					titulo='Alunos ativos'
					icone={Users}
					tom='violet'
					erro={erroAlunos}
					valor={totalAlunosAtivos.toLocaleString("pt-BR")}
					rodape={<span>plano vigente hoje, pelo recepcao</span>}
				/>
			</div>

			<div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
				<Kpi
					titulo='Ticket médio'
					icone={Ticket}
					tom='slate'
					erro={erroAlunos}
					valor={ticketMedio > 0 ? formatBRL(ticketMedio) : "—"}
					rodape={
						<span>
							faturamento{usarAnterior ? ` de ${nomeMesAnterior}` : ""} ÷ alunos ativos
						</span>
					}
				/>
				<Kpi
					titulo='Ponto de equilíbrio'
					icone={Scale}
					tom='slate'
					erro={erroAlunos}
					valor={pontoEquilibrio > 0 ? `${pontoEquilibrio.toLocaleString("pt-BR")} alunos` : "—"}
					rodape={
						pontoEquilibrio > 0 ? (
							totalAlunosAtivos >= pontoEquilibrio ? (
								<span className='text-emerald-700 dark:text-emerald-400'>
									{(totalAlunosAtivos - pontoEquilibrio).toLocaleString("pt-BR")} acima · fixas{" "}
									{formatBRLCurto(fixasBase)}
								</span>
							) : (
								<span className='text-rose-600'>
									faltam {(pontoEquilibrio - totalAlunosAtivos).toLocaleString("pt-BR")} · fixas{" "}
									{formatBRLCurto(fixasBase)}
								</span>
							)
						) : null
					}
				/>
				<Kpi
					titulo='Evasão no mês'
					icone={UserMinus}
					tom='slate'
					erro={erroCancelamentos}
					valor={totalAlunosAtivos > 0 ? formatPct(evasao, 2) : "—"}
					rodape={
						<span>
							{totalCancelamentos} {totalCancelamentos === 1 ? "cancelamento" : "cancelamentos"}
						</span>
					}
				/>
				<Kpi
					titulo='Em aberto no mês'
					icone={HandCoins}
					tom='slate'
					valor={formatBRL(emAbertoMes.total)}
					rodape={
						<Link to='/contas' className='underline-offset-4 hover:underline'>
							{emAbertoMes.quantidade} {emAbertoMes.quantidade === 1 ? "conta a pagar" : "contas a pagar"}
						</Link>
					}
				/>
			</div>

			<VencimentosCard vencimentos={vencimentos} />

			<div className='grid grid-cols-1 gap-4 lg:grid-cols-5'>
				<Card className='shadow-xs lg:col-span-3'>
					<CardHeader>
						<CardTitle className='text-base'>Receitas x despesas</CardTitle>
						<CardDescription>Últimos 6 meses</CardDescription>
					</CardHeader>
					<CardContent>
						<ChartContainer config={chartConfig} className='h-[280px] w-full'>
							<BarChart data={evolucaoFinanceira} barGap={2} barCategoryGap='28%'>
								<CartesianGrid vertical={false} strokeOpacity={0.35} />
								<XAxis dataKey='mesLabel' tickLine={false} axisLine={false} tickMargin={8} />
								<YAxis
									tickLine={false}
									axisLine={false}
									tickMargin={8}
									width={84}
									tickFormatter={(v) => formatBRLCurto(v as number)}
								/>
								<ChartTooltip
									cursor={{ fillOpacity: 0.4 }}
									content={<ChartTooltipContent formatter={(value, name) => (
										<div className='flex w-full items-center justify-between gap-4'>
											<span className='text-muted-foreground'>
												{chartConfig[name as keyof typeof chartConfig]?.label ?? name}
											</span>
											<span className='font-mono font-medium tabular-nums'>{formatBRL(value as number)}</span>
										</div>
									)} />}
								/>
								<Bar dataKey='receitas' fill='var(--color-receitas)' radius={[4, 4, 0, 0]} maxBarSize={36} />
								<Bar dataKey='despesas' fill='var(--color-despesas)' radius={[4, 4, 0, 0]} maxBarSize={36} />
								<ChartLegend content={<ChartLegendContent />} />
							</BarChart>
						</ChartContainer>
					</CardContent>
				</Card>

				<Card className='shadow-xs lg:col-span-2'>
					<CardHeader>
						<CardTitle className='text-base'>Para onde foi o dinheiro</CardTitle>
						<CardDescription>
							Despesas de {MESES[mes - 1].toLowerCase()} por categoria · {formatBRL(composicao.total)}
						</CardDescription>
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
		</div>
	);
}

function VencimentosCard({
	vencimentos,
}: {
	vencimentos: Awaited<ReturnType<typeof loader>>["vencimentos"];
}) {
	const { de, ate, itens, total } = vencimentos;
	const periodo = de === ate ? "hoje" : `de ${formatarDiaVencimento(de)} a ${formatarDiaVencimento(ate)}`;

	if (itens.length === 0) {
		return (
			<div className='flex items-center gap-3 rounded-xl border bg-card/60 px-4 py-3 text-sm shadow-xs'>
				<CircleCheck className='size-5 text-emerald-600' />
				<span>
					Nenhum título vencendo {periodo}.{" "}
					<Link to='/contas' className='text-muted-foreground underline-offset-4 hover:underline'>
						Ver contas a pagar
					</Link>
				</span>
			</div>
		);
	}

	return (
		<Card className='gap-0 overflow-hidden border-amber-300/70 py-0 shadow-xs dark:border-amber-800'>
			<div className='flex flex-wrap items-center gap-3 border-b border-amber-200/70 bg-amber-50 px-4 py-3 dark:border-amber-900 dark:bg-amber-950/30'>
				<span className='grid size-9 place-items-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300'>
					<CalendarClock className='size-[18px]' />
				</span>
				<div className='min-w-0 flex-1'>
					<p className='text-sm font-medium'>Vencimentos {periodo}</p>
					<p className='text-xs text-muted-foreground'>
						{itens.length} {itens.length === 1 ? "título" : "títulos"} ·{" "}
						<Link to='/contas' className='underline-offset-4 hover:underline'>
							abrir contas a pagar
						</Link>
					</p>
				</div>
				<span className='text-xl font-semibold tracking-tight tabular-nums'>{formatBRL(total)}</span>
			</div>
			<ul className='divide-y text-sm'>
				{itens.map((item) => (
					<li key={item.id} className='flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40'>
						{de !== ate && item.data ? (
							<Badge variant='outline' className='w-[4.5rem] shrink-0 justify-center font-normal'>
								{formatarDiaVencimento(item.data)}
							</Badge>
						) : null}
						<span className='min-w-0 flex-1 truncate'>
							<span className='font-medium'>{item.descricao || item.conta || "—"}</span>
							{item.descricao && item.conta ? (
								<span className='text-muted-foreground'> · {item.conta}</span>
							) : null}
						</span>
						{item.boleto && /^https?:\/\//.test(item.boleto) ? (
							<a
								href={item.boleto}
								target='_blank'
								rel='noopener noreferrer'
								title='Ver boleto'
								className='rounded-md p-1 text-orange-500 hover:bg-orange-50 hover:text-orange-600'>
								<Barcode className='size-4' />
							</a>
						) : null}
						<span className='w-28 shrink-0 text-right font-medium tabular-nums'>{formatBRL(item.valor)}</span>
					</li>
				))}
			</ul>
		</Card>
	);
}
