import { db } from "~/db.server";
import { dataDoDiaISO, somarDiasISO } from "~/lib/despesas-calendar";
import { INICIO_FLUXO } from "~/lib/fluxo";
import { diaNoBanco } from "~/lib/stone";
import { depositosDoArquivo } from "~/models/stone.server";

/**
 * Fluxo de caixa PREVISTO: o que vai entrar e sair a partir de hoje.
 * Só lê — não grava nada. Mesmo esquema do brassacoAdm, com as fontes da
 * Quattor, e nada de antes de `INICIO_FLUXO` (01/12/2026).
 *
 * Entradas
 * - cartao: parcelas de cartão a receber da Stone. A agenda vem da coleção
 *   `Recebivel` do recepcao (mesmo banco): cada venda 12x tem 12 parcelas com
 *   data de vencimento. O líquido previsto dela quase sempre está vazio, então
 *   o valor é o bruto × a relação líquido/bruto MEDIDA nos depósitos da Stone
 *   já baixados (`stone_arquivos`) — ver `fatorLiquidoMedido`;
 * - cheque: cheques a depositar ("bom para"), da mesma coleção.
 * Saídas
 * - conta_pagar: despesas não pagas (Contas a pagar), pela data;
 * - folha: lançamentos da folha ainda não pagos (valor − adiantamento).
 */

export type OrigemFluxo = "cartao" | "cheque" | "conta_pagar" | "folha";

export type ItemFluxo = {
	/** `YYYY-MM-DD` */
	data: string;
	tipo: "entrada" | "saida";
	origem: OrigemFluxo;
	descricao: string;
	valor: number;
};

/** Sem medição possível (nenhum depósito ainda): taxa típica observada em nov/2026. */
const FATOR_PADRAO = 0.96;

async function consultar<T>(colecao: string, pipeline: unknown[]): Promise<T[]> {
	const r = (await db.$runCommandRaw({
		aggregate: colecao,
		pipeline,
		// Sem batchSize o Mongo devolve só os 101 primeiros documentos no primeiro lote.
		cursor: { batchSize: 1_000_000 },
		// biome-ignore lint: o tipo do Prisma não aceita o pipeline genérico.
	} as any)) as unknown as { cursor: { firstBatch: T[] } };
	return r.cursor.firstBatch;
}

const dataMongo = (iso: string) => ({ $date: `${iso}T00:00:00.000Z` });

/** Sábado/domingo → segunda. */
function proximoDiaUtil(iso: string) {
	const [y, m, d] = iso.split("-").map(Number);
	const semana = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return semana === 6 ? somarDiasISO(iso, 2) : semana === 0 ? somarDiasISO(iso, 1) : iso;
}

type ParcelaAgregada = { dia: string; forma: string; bruto: number; n: number };

/**
 * Parcelas a receber do `Recebivel` (recepcao), somadas por dia de vencimento
 * (em Brasília) e forma. `dataVencimento` é gravado à meia-noite de Brasília.
 */
async function parcelasPorDia(de: string, ate: string, formas: string[]) {
	return consultar<ParcelaAgregada>("Recebivel", [
		{
			$match: {
				status: "previsto",
				formaPagamento: { $in: formas },
				// Margem de um dia em cada ponta por causa do fuso; o filtro fino é depois.
				dataVencimento: { $gte: dataMongo(somarDiasISO(de, -1)), $lt: dataMongo(somarDiasISO(ate, 2)) },
			},
		},
		{
			$group: {
				_id: {
					dia: { $dateToString: { format: "%Y-%m-%d", date: "$dataVencimento", timezone: "America/Sao_Paulo" } },
					forma: "$formaPagamento",
				},
				bruto: { $sum: "$valorBrutoCentavos" },
				n: { $sum: 1 },
			},
		},
		{ $project: { _id: 0, dia: "$_id.dia", forma: "$_id.forma", bruto: { $divide: ["$bruto", 100] }, n: 1 } },
	]);
}

/**
 * Quanto do bruto da agenda chega de fato no banco: soma dos depósitos da
 * Stone ÷ bruto das parcelas de cartão com vencimento nos mesmos dias, nos
 * últimos 30 dias com arquivo baixado. Absorve a taxa (MDR) e os cancelamentos.
 */
export async function fatorLiquidoMedido(hoje: string): Promise<{ fator: number; dias: number }> {
	const de = somarDiasISO(hoje, -30);
	const arquivos = await db.stone_arquivos.findMany({
		where: { data: { gte: de, lt: hoje } },
		select: { data: true, depositos: true },
	});
	const depositadoPorDia = new Map<string, number>();
	for (const a of arquivos) {
		const valor = depositosDoArquivo(a.depositos).reduce((s, d) => s + d.valor, 0);
		depositadoPorDia.set(a.data, (depositadoPorDia.get(a.data) ?? 0) + valor);
	}
	const diasComDeposito = [...depositadoPorDia.entries()].filter(([, v]) => v > 0).map(([d]) => d);
	if (diasComDeposito.length < 3) return { fator: FATOR_PADRAO, dias: 0 };
	const parcelas = await parcelasPorDia(de, hoje, ["cartao_credito", "cartao_debito"]);
	const conjunto = new Set(diasComDeposito);
	const bruto = parcelas.filter((p) => conjunto.has(p.dia)).reduce((s, p) => s + p.bruto, 0);
	const depositado = diasComDeposito.reduce((s, d) => s + (depositadoPorDia.get(d) ?? 0), 0);
	if (bruto <= 0) return { fator: FATOR_PADRAO, dias: 0 };
	const fator = Math.min(1, Math.max(0.85, depositado / bruto));
	return { fator, dias: diasComDeposito.length };
}

async function entradasRecebiveis(hoje: string, ate: string, fator: number): Promise<ItemFluxo[]> {
	const parcelas = await parcelasPorDia(hoje, ate, ["cartao_credito", "cartao_debito", "cheque"]);
	// Junta no dia em que o dinheiro entra (vencimento de domingo soma com o de segunda).
	const porDia = new Map<string, { data: string; forma: string; bruto: number; n: number }>();
	for (const p of parcelas) {
		const cheque = p.forma === "cheque";
		// Cartão: dia em que o banco credita (fim de semana/feriado do DF → próximo dia útil).
		const data = cheque ? proximoDiaUtil(p.dia) : diaNoBanco(p.dia);
		if (data < hoje || data > ate) continue;
		const k = `${data}|${p.forma}`;
		const atual = porDia.get(k) ?? { data, forma: p.forma, bruto: 0, n: 0 };
		atual.bruto += p.bruto;
		atual.n += p.n;
		porDia.set(k, atual);
	}
	return [...porDia.values()].map((p): ItemFluxo => {
		const cheque = p.forma === "cheque";
		return {
			data: p.data,
			tipo: "entrada",
			origem: cheque ? "cheque" : "cartao",
			descricao: cheque
				? `Cheques (${p.n} ${p.n === 1 ? "folha" : "folhas"})`
				: `Stone ${p.forma === "cartao_debito" ? "débito" : "crédito"} (${p.n} ${p.n === 1 ? "parcela" : "parcelas"})`,
			valor: cheque ? p.bruto : p.bruto * fator,
		};
	});
}

async function saidasContasAPagar(ate: string): Promise<ItemFluxo[]> {
	const despesas = await db.despesas.findMany({
		where: { pago: false, data: { gte: dataDoDiaISO(INICIO_FLUXO), lte: dataDoDiaISO(ate) } },
		select: { data: true, valor: true, conta: true, descricao: true },
	});
	return despesas.flatMap((d): ItemFluxo[] =>
		d.data
			? [
					{
						// Vence no fim de semana, paga na segunda.
						data: proximoDiaUtil(d.data.toISOString().slice(0, 10)),
						tipo: "saida",
						origem: "conta_pagar",
						descricao: [d.conta, d.descricao].filter(Boolean).join(" · ") || "Conta a pagar",
						valor: Number(d.valor || 0),
					},
				]
			: [],
	);
}

async function saidasFolha(ate: string): Promise<ItemFluxo[]> {
	const funcionarios = await db.folha.findMany({ select: { nome: true, salarios: true } });
	const itens: ItemFluxo[] = [];
	for (const f of funcionarios) {
		for (const s of f.salarios ?? []) {
			if (s.pago || !s.data) continue;
			const data = s.data.toISOString().slice(0, 10);
			if (data < INICIO_FLUXO || data > ate) continue;
			const valor = Number(s.valor || 0) - Number(s.adiantamento || 0);
			if (valor <= 0) continue;
			itens.push({
				data,
				tipo: "saida",
				origem: "folha",
				descricao: `Folha · ${f.nome}${s.tipo?.startsWith("decimo") ? " (13º)" : ""}`,
				valor,
			});
		}
	}
	return itens;
}

export type FluxoCaixa = {
	hoje: string;
	ate: string;
	/** Entradas e saídas de hoje até `ate`. */
	itens: ItemFluxo[];
	/** Saídas vencidas antes de hoje (desde 01/12) e ainda em aberto — fora do fluxo, mostradas à parte. */
	atrasados: ItemFluxo[];
	/** Relação líquido/bruto usada nos cartões e em quantos dias de depósito ela foi medida. */
	fatorCartao: { fator: number; dias: number };
};

export async function montarFluxoCaixa(hoje: string, ate: string): Promise<FluxoCaixa> {
	const fatorCartao = await fatorLiquidoMedido(hoje);
	const [recebiveis, contas, folha] = await Promise.all([
		entradasRecebiveis(hoje, ate, fatorCartao.fator),
		saidasContasAPagar(ate),
		saidasFolha(ate),
	]);
	const saidas = [...contas, ...folha];
	return {
		hoje,
		ate,
		itens: [...recebiveis, ...saidas.filter((i) => i.data >= hoje)],
		// Cartão "atrasado" não entra: a baixa das parcelas no recepcao não é
		// confiável o bastante para chamar de atraso (o que a Stone pagou está
		// na Conciliação).
		atrasados: saidas.filter((i) => i.data < hoje && i.data >= INICIO_FLUXO),
		fatorCartao,
	};
}

/**
 * O que já entrou e saiu de `desde` (nunca antes de 01/12/2026) até hoje, inclusive:
 * receitas lançadas e despesas pagas. Leva o saldo informado até o saldo de
 * hoje, de onde o fluxo previsto parte.
 */
export async function movimentoRealizado(desdeISO: string, hoje: string) {
	const desde = desdeISO < INICIO_FLUXO ? INICIO_FLUXO : desdeISO;
	const [receitas, despesas] = await Promise.all([
		db.receitas.findMany({
			where: { data: { gte: dataDoDiaISO(desde), lte: dataDoDiaISO(hoje) } },
			select: { valor: true },
		}),
		db.despesas.findMany({
			where: { pago: true, data: { gte: dataDoDiaISO(desde), lte: dataDoDiaISO(hoje) } },
			select: { valor: true },
		}),
	]);
	const somar = (lista: { valor: number | null }[]) => lista.reduce((s, x) => s + Number(x.valor || 0), 0);
	return { recebido: somar(receitas), pago: somar(despesas) };
}
