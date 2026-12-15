import { Fragment, useState } from "react";
import { CabecalhoPagina, Pagina } from "~/components/pagina";
import { AlertTriangle, CircleCheck, ChevronDown, ChevronRight } from "lucide-react";
import { useFetcher, useSearchParams } from "react-router";
import type { Route } from "./+types/conciliacao";
import { hojeDataCivilUTC, somarDiasISO } from "~/lib/despesas-calendar";
import { INICIO_CONCILIACAO } from "~/lib/stone";
import {
	type LadoVenda,
	type VendaCartao,
	type VendaJustificada,
	confirmarDia,
	desfazerJustificativa,
	justificarVenda,
	getConferenciaCartao,
	getDiasCartao,
	type ConferenciaCartao,
	type DiaCartao,
} from "~/models/conciliacao.server";
import { sincronizarStone, statusStone } from "~/models/stone.server";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Badge } from "~/components/ui/badge";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";

export function meta() {
	return [{ title: "Conciliação — Financeiro Quattor" }];
}

const OPCOES_DIAS = [7, 15, 30, 60];
/** Baixa sozinho ao abrir a tela quando faltam poucos arquivos. */
const AUTO_SINCRONIZAR_ATE = 9;

export async function loader({ request }: Route.LoaderArgs) {
	const url = new URL(request.url);
	const diasParam = Number(url.searchParams.get("dias"));
	const dias = OPCOES_DIAS.includes(diasParam) ? diasParam : 15;
	const hoje = hojeDataCivilUTC().toISOString().slice(0, 10);
	const desde = somarDiasISO(hoje, -(dias - 1));
	const de = desde < INICIO_CONCILIACAO ? INICIO_CONCILIACAO : desde;

	let status = await statusStone();
	const pendentes = status.maquinas.reduce((s, m) => s + m.pendentes, 0);
	if (pendentes > 0 && pendentes <= AUTO_SINCRONIZAR_ATE) {
		await sincronizarStone(AUTO_SINCRONIZAR_ATE);
		status = await statusStone();
	}
	const [cartoes, conferencia] = await Promise.all([
		getDiasCartao(de, hoje),
		getConferenciaCartao(de, new Map(status.maquinas.map((m) => [m.stoneCode, m.ultimoDia]))),
	]);
	return { dias, status, cartoes, conferencia };
}

function texto(formData: FormData, campo: string) {
	const v = formData.get(campo);
	return typeof v === "string" ? v.trim() : "";
}

export async function action({ request }: Route.ActionArgs) {
	const formData = await request.formData();
	const intent = texto(formData, "intent");
	try {
		if (intent === "dia") {
			await confirmarDia(texto(formData, "dia"));
		} else if (intent === "dias") {
			const lista = JSON.parse(texto(formData, "dias") || "[]") as string[];
			for (const dia of lista) await confirmarDia(dia);
		} else if (intent === "justificar") {
			await justificarVenda({
				lado: texto(formData, "lado") as LadoVenda,
				codigo: texto(formData, "codigo"),
				justificativa: texto(formData, "justificativa"),
				dia: texto(formData, "dia"),
				valor: Number(texto(formData, "valor")) || 0,
			});
		} else if (intent === "desfazerJustificativa") {
			await desfazerJustificativa(texto(formData, "id"));
		} else if (intent === "sincronizar") {
			const r = await sincronizarStone(45);
			if (r.erros.length) return { erro: r.erros.join(" · ") };
		}
	} catch (e) {
		return { erro: e instanceof Error ? e.message : String(e) };
	}
	return { erro: null };
}

const brl = (v: number) =>
	new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
function rotuloDia(iso: string) {
	const [y, m, d] = iso.split("-").map(Number);
	return `${DIAS_SEMANA[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

const BANCOS: Record<string, string> = { "341": "Itaú", "237": "Bradesco", "077": "Inter", "77": "Inter" };
function rotuloConta(banco: string | null, agencia: string | null, conta: string | null) {
	return `${BANCOS[banco ?? ""] ?? `Banco ${banco ?? "?"}`} ${agencia ?? "?"} / ${conta ?? "?"}`;
}

const valorPendente = (d: DiaCartao) =>
	d.depositos.filter((x) => !x.lancada).reduce((s, x) => s + x.valor, 0);

export default function Conciliacao({ loaderData }: Route.ComponentProps) {
	const { dias, status, cartoes, conferencia } = loaderData;
	const [searchParams, setSearchParams] = useSearchParams();
	const fetcherTodos = useFetcher<typeof action>();
	const fetcherSync = useFetcher<typeof action>();

	const pendentes = cartoes.filter((d) => d.status === "pendente" || d.status === "parcial");
	const diasStone = status.maquinas.reduce((s, m) => s + m.pendentes, 0);
	const erro = fetcherTodos.data?.erro || fetcherSync.data?.erro;

	return (
		<Pagina>
			<CabecalhoPagina
				titulo='Conciliação dos cartões'
				descricao={
					<>
						Depósitos da Stone no banco, dia a dia. Arquivos baixados até:{" "}
						{status.temChave
							? status.maquinas
									.map((m) => `${m.apelido} ${m.ultimoDia ? rotuloDia(m.ultimoDia) : "nenhum"}`)
									.join(" · ")
							: "sem STONE_KEY no servidor"}
						.
					</>
				}>
				<Select
					value={String(dias)}
					onValueChange={(v) => {
						const params = new URLSearchParams(searchParams);
						if (v === "15") params.delete("dias");
						else params.set("dias", v);
						setSearchParams(params);
					}}>
					<SelectTrigger className='w-[160px] bg-background'>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{OPCOES_DIAS.map((d) => (
							<SelectItem key={d} value={String(d)}>
								Últimos {d} dias
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{pendentes.length ? (
					<fetcherTodos.Form method='post'>
						<input type='hidden' name='intent' value='dias' />
						<input type='hidden' name='dias' value={JSON.stringify(pendentes.map((d) => d.dia))} />
						<Button type='submit' disabled={fetcherTodos.state !== "idle"}>
							Confirmar {pendentes.length} {pendentes.length === 1 ? "dia" : "dias"} (
							{brl(pendentes.reduce((s, d) => s + valorPendente(d), 0))})
						</Button>
					</fetcherTodos.Form>
				) : null}
				{diasStone > 0 ? (
					<fetcherSync.Form method='post'>
						<input type='hidden' name='intent' value='sincronizar' />
						<Button variant='outline' type='submit' disabled={fetcherSync.state !== "idle"}>
							{fetcherSync.state !== "idle"
								? "Baixando da Stone…"
								: `Baixar ${diasStone} ${diasStone === 1 ? "arquivo" : "arquivos"} da Stone`}
						</Button>
					</fetcherSync.Form>
				) : null}
			</CabecalhoPagina>

			<p className='text-xs text-muted-foreground'>
				Cada linha é um depósito, igual à linha "RECEBIMENTO STONE" do extrato, no dia em que o banco credita (o
				que a Stone deposita em fim de semana ou feriado do DF cai no dia útil seguinte). Confirmar o dia lança
				uma receita de Débito ou Crédito por depósito. A partir de {rotuloDia(INICIO_CONCILIACAO)} os cartões
				entram só por aqui.
			</p>
			{erro ? <p className='text-sm text-red-600'>{erro}</p> : null}

			<Conferencia conferencia={conferencia} />

			<div className='overflow-hidden rounded-lg border bg-card shadow-xs'>
				<Table>
					<TableHeader className='bg-muted'>
						<TableRow>
							<TableHead>Dia</TableHead>
							<TableHead>Máquina</TableHead>
							<TableHead>Cartão</TableHead>
							<TableHead>Depositado em</TableHead>
							<TableHead className='text-right'>Valor</TableHead>
							<TableHead>Receita</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{cartoes.length === 0 ? (
							<TableRow>
								<TableCell colSpan={6} className='py-6 text-center text-muted-foreground'>
									Nenhum depósito da Stone no período.
								</TableCell>
							</TableRow>
						) : null}
						{cartoes.map((d) => (
							<Fragment key={d.dia}>
								{d.depositos.map((x, i) => (
									<TableRow key={`${x.stoneCode}|${x.id}`}>
										<TableCell>{i === 0 ? rotuloDia(d.dia) : null}</TableCell>
										<TableCell>
											{x.apelido}
											{x.diaStone !== d.dia ? (
												<span className='block text-xs text-muted-foreground'>
													Stone registrou em {rotuloDia(x.diaStone)}
												</span>
											) : null}
										</TableCell>
										<TableCell>
											{x.bandeira ?? "Cartão"}{" "}
											<span className='text-muted-foreground'>
												{x.tipo === "debito" ? "débito" : "crédito"}
											</span>
										</TableCell>
										<TableCell className='text-sm text-muted-foreground'>
											{rotuloConta(x.banco, x.agencia, x.conta)}
										</TableCell>
										<TableCell className='text-right font-mono tabular-nums'>{brl(x.valor)}</TableCell>
										<TableCell>
											{x.lancada ? <Badge variant='secondary'>lançada</Badge> : null}
										</TableCell>
									</TableRow>
								))}
								<TableRow className='bg-muted/20 hover:bg-muted/20'>
									<TableCell />
									<TableCell colSpan={3} className='text-sm'>
										<span className='text-muted-foreground'>Total do dia</span>
										{d.status === "extrato" ? (
											<span className='ml-2 text-muted-foreground'>
												· extrato: {brl(d.totalExtrato)}
											</span>
										) : null}
										<ResumoPrevisto dia={d} />
									</TableCell>
									<TableCell className='text-right font-mono font-medium tabular-nums'>
										{brl(d.totalStone)}
									</TableCell>
									<TableCell>
										<StatusDia dia={d} />
									</TableCell>
								</TableRow>
							</Fragment>
						))}
					</TableBody>
				</Table>
			</div>
		</Pagina>
	);
}

function StatusDia({ dia: d }: { dia: DiaCartao }) {
	const fetcher = useFetcher<typeof action>();
	if (d.status === "lancada") return <Badge variant='secondary'>lançado</Badge>;
	if (d.status === "extrato") {
		const confere = Math.abs(d.totalExtrato - d.totalStone) < 0.01;
		return confere ? (
			<Badge variant='secondary'>importado pelo extrato · confere</Badge>
		) : (
			<span className='text-sm text-amber-600'>
				importado pelo extrato · diferença {brl(d.totalExtrato - d.totalStone)}
			</span>
		);
	}
	return (
		<fetcher.Form method='post' className='inline-flex items-center gap-2'>
			<input type='hidden' name='intent' value='dia' />
			<input type='hidden' name='dia' value={d.dia} />
			<Button size='sm' type='submit' disabled={fetcher.state !== "idle"}>
				{d.status === "parcial" ? `Lançar o restante (${brl(valorPendente(d))})` : "Confirmar"}
			</Button>
			{fetcher.data?.erro ? <span className='text-xs text-red-600'>{fetcher.data.erro}</span> : null}
		</fetcher.Form>
	);
}

/** Previsto pela Stone x pago x depositado, com os descontos do dia. */
function ResumoPrevisto({ dia: d }: { dia: DiaCartao }) {
	const [aberto, setAberto] = useState(false);
	const descontos = d.ajustes.reduce((s, a) => s + a.valor, 0);
	return (
		<div className='mt-1 flex flex-col gap-1 text-xs text-muted-foreground'>
			<span className='flex flex-wrap items-center gap-x-1.5'>
				<span>previsto {brl(d.previsto)}</span>
				{d.naoPago > 0.005 ? (
					<span className='inline-flex items-center gap-1 font-medium text-red-600'>
						<AlertTriangle className='size-3.5' />
						{brl(d.naoPago)} não pago
					</span>
				) : (
					<span className='inline-flex items-center gap-1 text-emerald-700'>
						<CircleCheck className='size-3.5' /> tudo pago
					</span>
				)}
				{Math.abs(d.pagas - d.previsto + d.naoPago) > 0.01 ? (
					<span>· pago {brl(d.pagas)}</span>
				) : null}
				{d.ajustes.length ? (
					<button
						tabIndex={0}
						type='button'
						onClick={() => setAberto((v) => !v)}
						className='inline-flex items-center gap-0.5 underline-offset-2 hover:underline'>
						· {descontos < 0 ? "descontos" : "ajustes"} {brl(descontos)}
						{aberto ? <ChevronDown className='size-3' /> : <ChevronRight className='size-3' />}
					</button>
				) : null}
			</span>
			{aberto ? (
				<ul className='ml-2 border-l pl-2'>
					{d.ajustes.map((a, i) => (
						<li key={i} className='flex justify-between gap-4'>
							<span>
								{a.apelido} · {a.descricao}
							</span>
							<span className={`font-mono tabular-nums ${a.valor < 0 ? "text-red-600" : ""}`}>
								{brl(a.valor)}
							</span>
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

function Alerta({
	ok,
	titulo,
	resumo,
	children,
}: {
	ok: boolean;
	titulo: string;
	resumo: React.ReactNode;
	children?: React.ReactNode;
}) {
	const [aberto, setAberto] = useState(false);
	return (
		<div
			className={`rounded-xl border p-4 ${
				ok
					? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/20"
					: "border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/20"
			}`}>
			<div className='flex items-start gap-3'>
				{ok ? (
					<CircleCheck className='mt-0.5 size-5 shrink-0 text-emerald-600' />
				) : (
					<AlertTriangle className='mt-0.5 size-5 shrink-0 text-amber-600' />
				)}
				<div className='min-w-0 flex-1'>
					<p className='font-medium'>{titulo}</p>
					<div className='text-sm text-muted-foreground'>{resumo}</div>
				</div>
				{children ? (
					<Button size='sm' variant='outline' className='shrink-0 bg-background' onClick={() => setAberto((v) => !v)}>
						{aberto ? "Esconder" : "Ver detalhes"}
					</Button>
				) : null}
			</div>
			{aberto && children ? <div className='mt-3 rounded-lg border bg-background p-2'>{children}</div> : null}
		</div>
	);
}

/** O que devia ter chegado e não chegou, e recepção x maquininha (igual ao brassacoAdm). */
function Conferencia({ conferencia }: { conferencia: ConferenciaCartao }) {
	const { naoPagas, vendas } = conferencia;
	const totalNaoPago = naoPagas.reduce((s, p) => s + p.liquido, 0);
	const problemas = vendas.soRecepcao.length + vendas.soStone.length + vendas.valorDiferente.length;
	return (
		<div className='grid items-start gap-4 lg:grid-cols-2'>
			<Alerta
				ok={naoPagas.length === 0}
				titulo='Previsto x depositado'
				resumo={
					naoPagas.length === 0 ? (
						"Tudo o que a Stone previu pagar até o último arquivo baixado foi pago. Os descontos de cada dia (cancelamentos) aparecem no total do dia."
					) : (
						<>
							{naoPagas.length}{" "}
							{naoPagas.length === 1 ? "parcela prevista não foi paga" : "parcelas previstas não foram pagas"}:{" "}
							<span className='font-medium text-foreground'>{brl(totalNaoPago)}</span>. Confira no portal da Stone.
						</>
					)
				}>
				{naoPagas.length ? (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Cairia em</TableHead>
								<TableHead>Máquina</TableHead>
								<TableHead>Venda</TableHead>
								<TableHead className='text-right'>Líquido</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{naoPagas.map((p, i) => (
								<TableRow key={`${p.stoneCode}-${p.previstaEm}-${i}`}>
									<TableCell>{rotuloDia(p.diaBanco)}</TableCell>
									<TableCell>{p.apelido}</TableCell>
									<TableCell className='text-sm text-muted-foreground'>
										{p.vendaEm ? rotuloDia(p.vendaEm) : "?"} · {p.tipo === "debito" ? "débito" : "crédito"}
										{p.parcelas && p.parcelas > 1 ? ` · parcela ${p.parcela}/${p.parcelas}` : ""}
									</TableCell>
									<TableCell className='text-right font-mono tabular-nums'>{brl(p.liquido)}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				) : null}
			</Alerta>

			<Alerta
				ok={problemas === 0}
				titulo='Vendas no cartão: recepção x maquininha'
				resumo={
					<>
						{problemas === 0
							? `Cada venda de cartão da recepção tem a sua na maquininha (${vendas.batem + vendas.outroDia.length + vendas.codigoDiferente.length} vendas, casadas pelo código da Stone).`
							: `${problemas} ${problemas === 1 ? "venda sem par" : "vendas sem par"} entre a recepção e a maquininha.`}
						{vendas.justificadas.length
							? ` ${vendas.justificadas.length} ${vendas.justificadas.length === 1 ? "justificada" : "justificadas"}.`
							: ""}
					</>
				}>
				{problemas || vendas.justificadas.length ? (
					<div className='flex flex-col gap-3 p-2 text-sm'>
						<ListaVendas
							titulo='Na recepção e não na maquininha'
							explicacao='Lançada como cartão, mas nenhuma das maquininhas tem essa venda. Pode ter sido recusada, paga de outro jeito ou passada em outra máquina.'
							vendas={vendas.soRecepcao}
							lado='recepcao'
						/>
						<ListaVendas
							titulo='Na maquininha e não na recepção'
							explicacao='Passou na maquininha e não há venda de cartão com esse código na recepção (lançada em outra forma, ou não lançada).'
							vendas={vendas.soStone}
							lado='stone'
						/>
						<ListaPares
							titulo='Valor diferente'
							explicacao='Mesmo código da Stone, valores diferentes.'
							pares={vendas.valorDiferente}
							alerta
						/>
						<ListaJustificadas justificadas={vendas.justificadas} />
					</div>
				) : null}
			</Alerta>
		</div>
	);
}

function descricaoVenda(v: VendaCartao) {
	const tipo = v.tipo === "debito" ? "débito" : `crédito${v.parcelas && v.parcelas > 1 ? ` ${v.parcelas}x` : ""}`;
	return `${rotuloDia(v.dia)} ${v.hora} · ${tipo}`;
}

function ListaVendas({
	titulo,
	explicacao,
	vendas,
	lado,
}: {
	titulo: string;
	explicacao: string;
	vendas: VendaCartao[];
	lado: LadoVenda;
}) {
	if (!vendas.length) return null;
	return (
		<section>
			<p className='font-medium text-amber-700'>{titulo}</p>
			<p className='mb-1 text-xs text-muted-foreground'>{explicacao}</p>
			<ul className='divide-y rounded-md border'>
				{vendas.map((v, i) => (
					<LinhaVendaSemPar key={`${v.codigo}-${i}`} venda={v} lado={lado} />
				))}
			</ul>
		</section>
	);
}

/** Uma venda sem par, com o botão para explicá-la e tirá-la do alerta. */
function LinhaVendaSemPar({ venda: v, lado }: { venda: VendaCartao; lado: LadoVenda }) {
	const fetcher = useFetcher<typeof action>();
	const [aberto, setAberto] = useState(false);
	const salvando = fetcher.state !== "idle";
	return (
		<li className='px-2 py-1.5'>
			<div className='flex items-center justify-between gap-3'>
				<span className='min-w-0'>
					{descricaoVenda(v)}
					<span className='block truncate text-xs text-muted-foreground'>
						{v.alunos.length ? v.alunos.join(", ") : (v.apelido ?? "")}
						{v.codigo ? ` · código ${v.codigo}` : " · sem código da Stone"}
					</span>
				</span>
				<span className='flex shrink-0 items-center gap-2'>
					<span className='font-mono tabular-nums'>{brl(v.valor)}</span>
					{v.codigo && !aberto ? (
						<Button size='sm' variant='outline' className='h-7 px-2 text-xs' onClick={() => setAberto(true)}>
							Justificar
						</Button>
					) : null}
				</span>
			</div>
			{aberto && v.codigo ? (
				<fetcher.Form method='post' className='mt-1.5 flex items-center gap-2'>
					<input type='hidden' name='intent' value='justificar' />
					<input type='hidden' name='lado' value={lado} />
					<input type='hidden' name='codigo' value={v.codigo} />
					<input type='hidden' name='dia' value={v.dia} />
					<input type='hidden' name='valor' value={v.valor} />
					<Input
						name='justificativa'
						required
						autoFocus
						placeholder='Ex.: venda de produto, não é da recepção'
						className='h-8 text-sm'
					/>
					<Button type='submit' size='sm' className='h-8' disabled={salvando}>
						{salvando ? "Salvando…" : "Salvar"}
					</Button>
					<Button type='button' size='sm' variant='ghost' className='h-8' onClick={() => setAberto(false)}>
						Cancelar
					</Button>
				</fetcher.Form>
			) : null}
			{fetcher.data?.erro ? <p className='mt-1 text-xs text-red-600'>{fetcher.data.erro}</p> : null}
		</li>
	);
}

/** Vendas sem par já explicadas: fora do alerta, mas à vista e reversíveis. */
function ListaJustificadas({ justificadas }: { justificadas: VendaJustificada[] }) {
	const fetcher = useFetcher<typeof action>();
	if (!justificadas.length) return null;
	return (
		<section>
			<p className='font-medium text-muted-foreground'>Justificadas</p>
			<p className='mb-1 text-xs text-muted-foreground'>Vendas sem par já explicadas; não contam no alerta.</p>
			<ul className='divide-y rounded-md border'>
				{justificadas.map((j) => (
					<li key={j.id} className='flex items-center justify-between gap-3 px-2 py-1.5'>
						<span className='min-w-0'>
							{descricaoVenda(j.venda)}
							<span className='block truncate text-xs text-muted-foreground'>
								{j.lado === "stone" ? "só na maquininha" : "só na recepção"} · {j.justificativa}
							</span>
						</span>
						<span className='flex shrink-0 items-center gap-2'>
							<span className='font-mono tabular-nums'>{brl(j.venda.valor)}</span>
							<fetcher.Form method='post'>
								<input type='hidden' name='intent' value='desfazerJustificativa' />
								<input type='hidden' name='id' value={j.id} />
								<Button
									type='submit'
									size='sm'
									variant='ghost'
									className='h-7 px-2 text-xs'
									disabled={fetcher.state !== "idle"}>
									Desfazer
								</Button>
							</fetcher.Form>
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}

function ListaPares({
	titulo,
	explicacao,
	pares,
	alerta,
}: {
	titulo: string;
	explicacao: string;
	pares: { recepcao: VendaCartao; stone: VendaCartao }[];
	alerta?: boolean;
}) {
	if (!pares.length) return null;
	return (
		<section>
			<p className={`font-medium ${alerta ? "text-amber-700" : "text-muted-foreground"}`}>{titulo}</p>
			<p className='mb-1 text-xs text-muted-foreground'>{explicacao}</p>
			<ul className='divide-y rounded-md border'>
				{pares.map(({ recepcao: r, stone: s }, i) => (
					<li key={i} className='flex items-center justify-between gap-3 px-2 py-1.5'>
						<span className='min-w-0'>
							<span className='block truncate'>{r.alunos.join(", ") || "Recepção"}</span>
							<span className='block text-xs text-muted-foreground'>
								maquininha {descricaoVenda(s)} · recepção {rotuloDia(r.dia)} {r.hora}
								{r.codigo !== s.codigo ? ` · código ${r.codigo ?? "—"} na recepção, ${s.codigo} na Stone` : ""}
							</span>
						</span>
						<span className='text-right font-mono tabular-nums'>
							{brl(s.valor)}
							{Math.abs(r.valor - s.valor) >= 0.01 ? (
								<span className='block text-xs text-amber-700'>recepção {brl(r.valor)}</span>
							) : null}
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}
